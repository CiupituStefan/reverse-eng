package app.custos.agent.data.api

import app.custos.agent.domain.BackoffPolicy
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.CertificatePinner
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Device API client (API section 3). Every call returns an [ApiResult]; nothing throws for
 * HTTP-level conditions. Auth header: `Authorization: Device <token>`.
 *
 * @param baseUrl e.g. `https://custos.example/api/v1`
 * @param tokenProvider returns the current device token (null before enrolment)
 * @param spkiPin optional `sha256/<base64>` SPKI pin for the server host (API section 6.7)
 */
class CustosApi(
    private val baseUrl: String,
    private val tokenProvider: () -> String?,
    spkiPin: String? = null,
    client: OkHttpClient? = null,
) {
    val json: Json = JSON

    private val http: OkHttpClient = (client?.newBuilder() ?: OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS))
        .apply {
            if (!spkiPin.isNullOrBlank()) {
                val host = baseUrl.toHttpUrl().host
                certificatePinner(CertificatePinner.Builder().add(host, spkiPin.trim()).build())
            }
        }
        .build()

    suspend fun health(): ApiResult<HealthResponse> = call("GET", "/health", null, HealthResponse.serializer(), auth = false)

    suspend fun policyText(lang: String): ApiResult<PolicyTextResponse> =
        call("GET", "/device/policy-text?lang=$lang", null, PolicyTextResponse.serializer(), auth = false)

    suspend fun enroll(req: EnrollRequest): ApiResult<EnrollResponse> =
        call("POST", "/device/enroll", body(EnrollRequest.serializer(), req), EnrollResponse.serializer(), auth = false)

    suspend fun heartbeat(req: HeartbeatRequest): ApiResult<HeartbeatResponse> =
        call("POST", "/device/heartbeat", body(HeartbeatRequest.serializer(), req), HeartbeatResponse.serializer())

    suspend fun events(req: EventsRequest): ApiResult<EventsResponse> {
        require(req.events.size in 1..500) { "1..500 events per request" }
        return call("POST", "/device/events", body(EventsRequest.serializer(), req), EventsResponse.serializer())
    }

    suspend fun locations(req: LocationsRequest): ApiResult<LocationsResponse> {
        require(req.locations.size in 1..500) { "1..500 locations per request" }
        return call("POST", "/device/locations", body(LocationsRequest.serializer(), req), LocationsResponse.serializer())
    }

    suspend fun policy(): ApiResult<DevicePolicyDto> = call("GET", "/device/policy", null, DevicePolicyDto.serializer())

    suspend fun commands(): ApiResult<CommandsResponse> = call("GET", "/device/commands", null, CommandsResponse.serializer())

    suspend fun commandResult(id: String, req: CommandResultRequest): ApiResult<Unit> =
        call("POST", "/device/commands/$id/result", body(CommandResultRequest.serializer(), req), null)

    suspend fun putApplications(req: ApplicationsRequest): ApiResult<ApplicationsResponse> {
        require(req.applications.size <= 2000) { "max 2000 applications" }
        return call("PUT", "/device/applications", body(ApplicationsRequest.serializer(), req), ApplicationsResponse.serializer())
    }

    suspend fun pushToken(req: PushTokenRequest): ApiResult<Unit> =
        call("POST", "/device/push-token", body(PushTokenRequest.serializer(), req), null)

    suspend fun putConsent(req: ConsentUpdateRequest): ApiResult<Unit> =
        call("PUT", "/device/consent", body(ConsentUpdateRequest.serializer(), req), null)

    suspend fun deleteDevice(): ApiResult<Unit> = call("DELETE", "/device", null, null)

    private fun <T> body(s: KSerializer<T>, v: T): RequestBody = json.encodeToString(s, v).toRequestBody(JSON_MEDIA)

    private suspend fun <T> call(method: String, path: String, body: RequestBody?, resp: KSerializer<T>?, auth: Boolean = true): ApiResult<T> =
        withContext(Dispatchers.IO) {
            val builder = Request.Builder().url(baseUrl.trimEnd('/') + path).header("Accept", "application/json")
            if (auth) {
                val token = tokenProvider() ?: return@withContext ApiResult.Unauthorized
                builder.header("Authorization", "Device $token")
            }
            builder.method(method, body ?: if (method == "POST" || method == "PUT") "{}".toRequestBody(JSON_MEDIA) else null)
            try {
                http.newCall(builder.build()).execute().use { r -> classify(r, resp) }
            } catch (e: IOException) {
                ApiResult.NetworkError(e)
            }
        }

    @Suppress("UNCHECKED_CAST")
    private fun <T> classify(r: Response, resp: KSerializer<T>?): ApiResult<T> {
        val text = r.body?.string().orEmpty()
        val retryAfter = BackoffPolicy.parseRetryAfter(r.header("Retry-After"))
        if (r.isSuccessful) {
            if (resp == null || resp == Unit.serializer()) return ApiResult.Success(Unit as T, r.code)
            return try {
                ApiResult.Success(json.decodeFromString(resp, text.ifBlank { "{}" }), r.code)
            } catch (e: Exception) {
                ApiResult.HttpError(r.code, "MalformedResponse", e.message)
            }
        }
        val err = try { json.decodeFromString(ErrorBody.serializer(), text) } catch (_: Exception) { null }
        val message = err?.message?.let { m -> (m as? JsonPrimitive)?.contentOrNull ?: m.toString() }
        return when (r.code) {
            410 -> ApiResult.Gone
            401 -> ApiResult.Unauthorized
            429 -> ApiResult.RateLimited(retryAfter)
            403 -> if (err?.error == "ConsentRequired") {
                val details = err.details.orEmpty().mapNotNull { it as? JsonObject }
                ApiResult.ConsentRequired(
                    types = details.mapNotNull { it["type"]?.jsonPrimitive?.contentOrNull },
                    requiredScopes = details.mapNotNull { it["requiredScope"]?.jsonPrimitive?.contentOrNull },
                    message = message,
                )
            } else ApiResult.HttpError(403, err?.error, message)
            503 -> if (retryAfter != null) ApiResult.RateLimited(retryAfter) else ApiResult.HttpError(503, err?.error, message)
            else -> ApiResult.HttpError(r.code, err?.error, message, retryAfter)
        }
    }

    companion object {
        val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
        val JSON = Json {
            ignoreUnknownKeys = true
            explicitNulls = false
            encodeDefaults = true
            isLenient = false
        }
    }
}
