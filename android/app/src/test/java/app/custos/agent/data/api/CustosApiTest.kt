package app.custos.agent.data.api

import app.custos.agent.sync.AgentController
import app.custos.agent.sync.EnrollError
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class CustosApiTest {
    private lateinit var server: MockWebServer
    private lateinit var api: CustosApi
    private var token: String? = "tok123"

    @Before
    fun setUp() {
        server = MockWebServer().apply { start() }
        api = CustosApi(server.url("/api/v1").toString(), { token })
    }

    @After
    fun tearDown() = server.shutdown()

    private fun json(code: Int, body: String) = MockResponse().setResponseCode(code).setHeader("Content-Type", "application/json").setBody(body)

    private val enrollReq = EnrollRequest(
        pairingCode = "K7Q2-9MZX", deviceName = "Pixel 8 — Ana", model = "Google Pixel 8", osVersion = "Android 15 (API 35)",
        agentVersion = "1.0.0", hardwareId = null,
        consent = ConsentDto("2026-11-01", "Ana Popescu", "2026-11-29T14:00:00.000Z", listOf("DEVICE_INFO", "APP_USAGE", "LOCATION")),
    )

    @Test
    fun `enroll sends contract body without auth and parses response`() = runBlocking {
        server.enqueue(json(201, """{"deviceId":"d-1","deviceToken":"abc_-","heartbeatIntervalSec":300,
            "policy":{"version":7,"heartbeatIntervalSec":300,"locationIntervalSec":900,"consentedScopes":["DEVICE_INFO"],
            "geofences":[],"appLimits":[{"packageName":"x","dailyMinutes":60}],"blockedApps":[],"downtime":null,
            "watchedFolders":["C:\\x"],"screenshotOnDemand":true}}"""))
        val r = api.enroll(enrollReq) as ApiResult.Success
        assertEquals("d-1", r.value.deviceId)
        assertEquals("abc_-", r.value.deviceToken)
        assertEquals(7, r.value.policy!!.version)
        assertEquals(60, r.value.policy!!.appLimits.single().dailyMinutes)
        assertNull(r.value.policy!!.downtime)

        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/v1/device/enroll", req.path)
        assertNull(req.getHeader("Authorization"))
        val body = Json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("ANDROID", body["platform"]!!.jsonPrimitive.content)
        assertEquals("K7Q2-9MZX", body["pairingCode"]!!.jsonPrimitive.content)
        assertFalse("null hardwareId must be omitted", body.containsKey("hardwareId"))
        val consent = body["consent"]!!.jsonObject
        assertEquals(setOf("policyVersion", "acceptedBy", "acceptedAt", "scopes"), consent.keys)
        assertEquals(3, consent["scopes"]!!.jsonArray.size)
    }

    @Test
    fun `enroll error mapping`() = runBlocking {
        server.enqueue(json(409, """{"statusCode":409,"error":"PolicyVersionMismatch","message":"policy changed"}"""))
        server.enqueue(json(409, """{"statusCode":409,"error":"Conflict","message":"code used"}"""))
        server.enqueue(json(404, """{"statusCode":404,"error":"Not Found","message":"unknown"}"""))
        server.enqueue(json(400, """{"statusCode":400,"error":"Bad Request","message":["x"],"details":[]}"""))
        assertEquals(EnrollError.POLICY_MISMATCH, AgentController.mapError(api.enroll(enrollReq)))
        assertEquals(EnrollError.CODE_USED_OR_EXPIRED, AgentController.mapError(api.enroll(enrollReq)))
        assertEquals(EnrollError.UNKNOWN_CODE, AgentController.mapError(api.enroll(enrollReq)))
        assertEquals(EnrollError.VALIDATION, AgentController.mapError(api.enroll(enrollReq)))
    }

    @Test
    fun `device calls carry the Device auth header`() = runBlocking {
        server.enqueue(json(200, """{"serverTime":"2026-11-29T14:00:00.000Z","pendingCommands":1,"policyVersion":7,"heartbeatIntervalSec":120}"""))
        val r = api.heartbeat(HeartbeatRequest("1.0.0", "Android 15 (API 35)", null, "WIFI", listOf(PermissionDto("PACKAGE_USAGE_STATS", "GRANTED")))) as ApiResult.Success
        assertEquals(1, r.value.pendingCommands)
        assertEquals(120, r.value.heartbeatIntervalSec)
        val req = server.takeRequest()
        assertEquals("Device tok123", req.getHeader("Authorization"))
        assertEquals("/api/v1/device/heartbeat", req.path)
        val body = Json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("WIFI", body["network"]!!.jsonPrimitive.content)
    }

    @Test
    fun `no token means unauthorized without any request`() = runBlocking {
        token = null
        assertEquals(ApiResult.Unauthorized, api.policy())
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `403 ConsentRequired is parsed with details`() = runBlocking {
        server.enqueue(json(403, """{"statusCode":403,"error":"ConsentRequired","message":"no consent",
            "details":[{"type":"USB","requiredScope":"USB"},{"type":"APP_USAGE","requiredScope":"APP_USAGE"}]}"""))
        val r = api.events(EventsRequest(listOf(EventDto("id", "USB", "2026-11-29T13:00:00.000Z", data = JsonObject(emptyMap())))))
        r as ApiResult.ConsentRequired
        assertEquals(listOf("USB", "APP_USAGE"), r.types)
        assertEquals(listOf("USB", "APP_USAGE"), r.requiredScopes)
        assertEquals("no consent", r.message)
    }

    @Test
    fun `plain 403 is not ConsentRequired`() = runBlocking {
        server.enqueue(json(403, """{"statusCode":403,"error":"Forbidden","message":"nope"}"""))
        val r = api.policy() as ApiResult.HttpError
        assertEquals(403, r.code)
    }

    @Test
    fun `410 maps to Gone for every endpoint`() = runBlocking {
        repeat(3) { server.enqueue(json(410, """{"statusCode":410,"error":"Gone","message":"revoked"}""")) }
        assertEquals(ApiResult.Gone, api.policy())
        assertEquals(ApiResult.Gone, api.commands())
        assertEquals(ApiResult.Gone, api.deleteDevice())
    }

    @Test
    fun `429 and 503 expose Retry-After`() = runBlocking {
        server.enqueue(json(429, """{"statusCode":429,"error":"Too Many Requests","message":"slow"}""").setHeader("Retry-After", "42"))
        server.enqueue(json(503, "{}").setHeader("Retry-After", "7"))
        server.enqueue(json(500, "{}"))
        assertEquals(ApiResult.RateLimited(42), api.policy())
        assertEquals(ApiResult.RateLimited(7), api.policy())
        assertTrue((api.policy() as ApiResult.HttpError).isServerError)
    }

    @Test
    fun `network failure is reported, not thrown`() = runBlocking {
        server.shutdown()
        assertTrue(api.policy() is ApiResult.NetworkError)
    }

    @Test
    fun `commands, results, consent, applications and delete use the contract paths`() = runBlocking {
        server.enqueue(json(200, """{"commands":[{"id":"c1","type":"SHOW_MESSAGE","payload":{"title":"Hi","body":"There"},"createdAt":"x","expiresAt":"y"}]}"""))
        server.enqueue(MockResponse().setResponseCode(204))
        server.enqueue(MockResponse().setResponseCode(200).setBody("{}"))
        server.enqueue(json(200, """{"count":2,"added":1,"removed":0}"""))
        server.enqueue(MockResponse().setResponseCode(204))
        server.enqueue(json(200, """{"policyVersion":"2026-11-01","language":"ro","title":"T","body":"# B","scopes":[{"scope":"LOCATION","title":"Localizare","description":"d"}]}"""))

        val cmds = api.commands() as ApiResult.Success
        assertEquals("Hi", cmds.value.commands.single().payload["title"]!!.jsonPrimitive.content)
        assertTrue(api.commandResult("c1", CommandResultRequest("SUCCEEDED", data = buildJsonObject { put("a", 1) })) is ApiResult.Success)
        assertTrue(api.putConsent(ConsentUpdateRequest("2026-11-01", "Ana", listOf("DEVICE_INFO"))) is ApiResult.Success)
        assertEquals(1, (api.putApplications(ApplicationsRequest(listOf(ApplicationDto("a", "A", "1", false)))) as ApiResult.Success).value.added)
        assertTrue(api.deleteDevice() is ApiResult.Success)
        val text = api.policyText("en") as ApiResult.Success
        assertEquals("Localizare", text.value.scopes.single().title)

        assertEquals("GET /api/v1/device/commands", server.takeRequest().let { "${it.method} ${it.path}" })
        assertEquals("POST /api/v1/device/commands/c1/result", server.takeRequest().let { "${it.method} ${it.path}" })
        assertEquals("PUT /api/v1/device/consent", server.takeRequest().let { "${it.method} ${it.path}" })
        assertEquals("PUT /api/v1/device/applications", server.takeRequest().let { "${it.method} ${it.path}" })
        assertEquals("DELETE /api/v1/device", server.takeRequest().let { "${it.method} ${it.path}" })
        val pt = server.takeRequest()
        assertEquals("GET /api/v1/device/policy-text?lang=en", "${pt.method} ${pt.path}")
        assertNull(pt.getHeader("Authorization"))
    }
}
