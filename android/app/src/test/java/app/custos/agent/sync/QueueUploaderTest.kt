package app.custos.agent.sync

import app.custos.agent.data.api.CustosApi
import app.custos.agent.data.api.EventDto
import app.custos.agent.domain.BackoffPolicy
import app.custos.agent.domain.ConsentScope
import app.custos.agent.domain.QueuePolicy
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import kotlin.random.Random

class InMemoryQueueStore : QueueStore {
    val items = ArrayList<QueuedItem>()
    private var next = 1L
    override suspend fun enqueue(kind: QueueKind, type: String, payloadJson: String, createdAtMs: Long) {
        items += QueuedItem(next++, kind, type, payloadJson, createdAtMs)
    }
    override suspend fun oldest(kind: QueueKind, limit: Int) = items.filter { it.kind == kind }.sortedBy { it.createdAtMs }.take(limit)
    override suspend fun delete(ids: Collection<Long>) { items.removeAll { it.id in ids } }
    override suspend fun deleteTypes(types: Collection<String>) { items.removeAll { it.type in types } }
    override suspend fun count() = items.size
    override suspend fun clear() = items.clear()
    override suspend fun enforceBounds(nowMs: Long): Int {
        val ev = QueuePolicy.evictions(items.map { QueuePolicy.Item(it.id, it.createdAtMs) }, nowMs)
        items.removeAll { it.id in ev }
        return ev.size
    }
}

class FakeBackoff : BackoffState {
    override var attempt = 0
    override var nextAttemptAtMs = 0L
}

class QueueUploaderTest {
    private lateinit var server: MockWebServer
    private lateinit var api: CustosApi
    private val store = InMemoryQueueStore()
    private val backoff = FakeBackoff()
    private var scopes = setOf(ConsentScope.DEVICE_INFO, ConsentScope.APP_USAGE, ConsentScope.LOCATION)
    private var now = 1_000_000L
    private var consentCallbacks = 0

    @Before
    fun setUp() {
        server = MockWebServer().apply { start() }
        api = CustosApi(server.url("/api/v1").toString(), { "t" })
    }

    @After
    fun tearDown() = server.shutdown()

    private fun uploader() = QueueUploader(
        api, store, backoff, BackoffPolicy(baseMs = 1000, capMs = 60_000, random = Random(3)),
        scopes = { scopes }, onConsentRequired = { consentCallbacks++ }, clock = { now },
    )

    private suspend fun addEvents(n: Int, type: String = "APP_USAGE") = repeat(n) { i ->
        val e = when (type) {
            "APP_USAGE" -> EventFactory.appUsage(app.custos.agent.domain.UsageSession("p$i", i * 1000L, i * 1000L + 500_000), "App")
            else -> EventFactory.battery(0.5, false, i.toLong())
        }
        store.enqueue(QueueKind.EVENT, e.type, CustosApi.JSON.encodeToString(EventDto.serializer(), e), now + i)
    }

    private fun ok() = MockResponse().setResponseCode(202).setBody("""{"accepted":1,"duplicates":0}""")

    @Test
    fun `uploads in batches of at most 500`() = runBlocking {
        addEvents(1201)
        repeat(3) { server.enqueue(ok()) }
        val r = uploader().flush() as FlushOutcome.Done
        assertEquals(1201, r.uploaded)
        assertEquals(0, store.count())
        val sizes = (1..3).map { Json.parseToJsonElement(server.takeRequest().body.readUtf8()).jsonObject["events"]!!.jsonArray.size }
        assertEquals(listOf(500, 500, 201), sizes)
    }

    @Test
    fun `locations are uploaded to the locations endpoint`() = runBlocking {
        val l = EventFactory.location(44.4, 26.1, 10.0, null, null, now, app.custos.agent.domain.LocationSource.GPS)
        store.enqueue(QueueKind.LOCATION, "LOCATION", CustosApi.JSON.encodeToString(app.custos.agent.data.api.LocationDto.serializer(), l), now)
        server.enqueue(MockResponse().setResponseCode(202).setBody("""{"accepted":1,"duplicates":0,"geofenceTransitions":[]}"""))
        assertEquals(1, (uploader().flush() as FlushOutcome.Done).uploaded)
        val req = server.takeRequest()
        assertEquals("/api/v1/device/locations", req.path)
        val loc = Json.parseToJsonElement(req.body.readUtf8()).jsonObject["locations"]!!.jsonArray[0].jsonObject
        assertEquals("GPS", loc["source"]!!.jsonPrimitive.content)
    }

    @Test
    fun `403 ConsentRequired purges rejected types and continues`() = runBlocking {
        addEvents(3, "APP_USAGE")
        addEvents(2, "BATTERY")
        server.enqueue(MockResponse().setResponseCode(403).setBody("""{"statusCode":403,"error":"ConsentRequired","message":"x","details":[{"type":"APP_USAGE","requiredScope":"APP_USAGE"}]}"""))
        server.enqueue(ok())
        val r = uploader().flush() as FlushOutcome.Done
        assertEquals(1, consentCallbacks)
        assertEquals(2, r.uploaded)
        assertEquals(3, r.droppedNoConsent)
        assertEquals(0, store.count())
        server.takeRequest()
        val second = Json.parseToJsonElement(server.takeRequest().body.readUtf8()).jsonObject["events"]!!.jsonArray
        assertTrue(second.all { it.jsonObject["type"]!!.jsonPrimitive.content == "BATTERY" })
    }

    @Test
    fun `queued items of withdrawn scopes are purged before upload`() = runBlocking {
        addEvents(2, "APP_USAGE")
        val l = EventFactory.location(1.0, 2.0, null, null, null, now, app.custos.agent.domain.LocationSource.FUSED)
        store.enqueue(QueueKind.LOCATION, "LOCATION", CustosApi.JSON.encodeToString(app.custos.agent.data.api.LocationDto.serializer(), l), now)
        scopes = setOf(ConsentScope.DEVICE_INFO)
        val r = uploader().flush() as FlushOutcome.Done
        assertEquals(3, r.droppedNoConsent)
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `410 returns Gone and leaves wiping to the caller`() = runBlocking {
        addEvents(2)
        server.enqueue(MockResponse().setResponseCode(410).setBody("{}"))
        assertEquals(FlushOutcome.Gone, uploader().flush())
        assertEquals(2, store.count())
    }

    @Test
    fun `429 honours Retry-After and gates the next flush`() = runBlocking {
        addEvents(2)
        server.enqueue(MockResponse().setResponseCode(429).setHeader("Retry-After", "120").setBody("{}"))
        val r = uploader().flush() as FlushOutcome.Deferred
        assertTrue(r.untilMs >= now + 120_000)
        assertEquals(1, backoff.attempt)
        assertEquals(2, store.count())
        // Before the deadline nothing is sent
        now += 60_000
        assertTrue(uploader().flush() is FlushOutcome.Deferred)
        assertEquals(1, server.requestCount)
        // After the deadline it retries and resets backoff on success
        now = r.untilMs + 1
        server.enqueue(ok())
        assertEquals(2, (uploader().flush() as FlushOutcome.Done).uploaded)
        assertEquals(0, backoff.attempt)
        assertEquals(0L, backoff.nextAttemptAtMs)
    }

    @Test
    fun `server errors back off exponentially`() = runBlocking {
        addEvents(1)
        server.enqueue(MockResponse().setResponseCode(500))
        server.enqueue(MockResponse().setResponseCode(502))
        uploader().flush(ignoreBackoff = true)
        uploader().flush(ignoreBackoff = true)
        assertEquals(2, backoff.attempt)
        assertTrue(backoff.nextAttemptAtMs in now..now + 2000)
        assertEquals(1, store.count())
    }

    @Test
    fun `validation error drops the poison batch`() = runBlocking {
        addEvents(2)
        server.enqueue(MockResponse().setResponseCode(400).setBody("""{"statusCode":400,"error":"Bad Request","message":"bad"}"""))
        val r = uploader().flush() as FlushOutcome.Done
        assertEquals(2, r.droppedInvalid)
        assertEquals(0, store.count())
    }

    @Test
    fun `network error defers`() = runBlocking {
        addEvents(1)
        server.shutdown()
        assertTrue(uploader().flush() is FlushOutcome.Deferred)
        assertEquals(1, store.count())
    }

    @Test
    fun `in-memory store enforces 7 day bound`() = runBlocking {
        store.enqueue(QueueKind.EVENT, "BATTERY", "{}", 0)
        store.enqueue(QueueKind.EVENT, "BATTERY", "{}", QueuePolicy.MAX_AGE_MS + 10)
        assertEquals(1, store.enforceBounds(QueuePolicy.MAX_AGE_MS + 20))
    }
}
