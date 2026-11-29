package app.custos.agent.data.api

/** Outcome of one device API call, already classified per the status table in API section 0. */
sealed interface ApiResult<out T> {
    data class Success<T>(val value: T, val code: Int) : ApiResult<T>

    /** 403 with error "ConsentRequired": [types] are the ActivityType names the server rejected. */
    data class ConsentRequired(val types: List<String>, val requiredScopes: List<String>, val message: String?) : ApiResult<Nothing>

    /** 410: device revoked/deleted. The agent must stop, wipe token + queue, show "disconnected". */
    data object Gone : ApiResult<Nothing>

    /** 429 (or 503 with Retry-After). */
    data class RateLimited(val retryAfterSec: Long?) : ApiResult<Nothing>

    /** 401: token invalid/missing. */
    data object Unauthorized : ApiResult<Nothing>

    data class HttpError(val code: Int, val error: String?, val message: String?, val retryAfterSec: Long? = null) : ApiResult<Nothing> {
        val isServerError: Boolean get() = code >= 500
    }

    data class NetworkError(val cause: Throwable) : ApiResult<Nothing>
}

inline fun <T, R> ApiResult<T>.map(f: (T) -> R): ApiResult<R> = when (this) {
    is ApiResult.Success -> ApiResult.Success(f(value), code)
    is ApiResult.ConsentRequired -> this
    ApiResult.Gone -> ApiResult.Gone
    is ApiResult.RateLimited -> this
    ApiResult.Unauthorized -> ApiResult.Unauthorized
    is ApiResult.HttpError -> this
    is ApiResult.NetworkError -> this
}
