package app.custos.agent.domain

import java.net.URI
import java.net.URLDecoder

/** Pairing code rules from API 3.1: 8 chars of [A-Z2-9], displayed as XXXX-XXXX. */
object PairingCode {
    private val VALID = Regex("^[A-Z2-9]{8}$")

    /** Strips dashes/whitespace and uppercases. Returns null if the result is not a valid code. */
    fun normalise(input: String): String? {
        val cleaned = input.filterNot { it == '-' || it.isWhitespace() }.uppercase()
        return if (VALID.matches(cleaned)) cleaned else null
    }

    /** Display/request form with dash, e.g. "K7Q2-9MZX". */
    fun format(input: String): String? = normalise(input)?.let { it.substring(0, 4) + "-" + it.substring(4) }
}

sealed interface ServerUrlResult {
    data class Ok(val apiBase: String) : ServerUrlResult
    data object Invalid : ServerUrlResult
    data object InsecureNotAllowed : ServerUrlResult
}

/**
 * Normalises what the user typed (or what the deep link carried) into the API base URL
 * `https://host[:port][/prefix]/api/v1` (no trailing slash).
 */
object ServerUrl {
    fun normalise(input: String, allowCleartext: Boolean): ServerUrlResult {
        var s = input.trim()
        if (s.isEmpty()) return ServerUrlResult.Invalid
        if (!s.contains("://")) s = "https://$s"
        val uri = try { URI(s) } catch (_: Exception) { return ServerUrlResult.Invalid }
        val scheme = uri.scheme?.lowercase() ?: return ServerUrlResult.Invalid
        if (scheme != "https" && scheme != "http") return ServerUrlResult.Invalid
        if (uri.host.isNullOrBlank()) return ServerUrlResult.Invalid
        if (scheme == "http" && !allowCleartext) return ServerUrlResult.InsecureNotAllowed
        var path = (uri.rawPath ?: "").trimEnd('/')
        if (!path.endsWith("/api/v1")) {
            path = when {
                path.endsWith("/api") -> "$path/v1"
                else -> "$path/api/v1"
            }
        }
        val port = if (uri.port == -1) "" else ":${uri.port}"
        return ServerUrlResult.Ok("$scheme://${uri.host.lowercase()}$port$path")
    }
}

data class EnrollLink(val server: String, val code: String?, val pin: String?)

/** Parses `custos://enroll?server=<base>&code=<code>[&pin=sha256/...]` (API 4.2 enrollUrl). */
object EnrollLinkParser {
    fun parse(link: String): EnrollLink? {
        val uri = try { URI(link.trim()) } catch (_: Exception) { return null }
        if (!uri.scheme.equals("custos", ignoreCase = true)) return null
        if (!uri.host.equals("enroll", ignoreCase = true)) return null
        val params = (uri.rawQuery ?: "").split('&').filter { it.isNotEmpty() }.associate { kv ->
            val idx = kv.indexOf('=')
            val k = if (idx < 0) kv else kv.substring(0, idx)
            val v = if (idx < 0) "" else kv.substring(idx + 1)
            URLDecoder.decode(k, "UTF-8") to URLDecoder.decode(v, "UTF-8")
        }
        val server = params["server"]?.takeIf { it.isNotBlank() } ?: return null
        return EnrollLink(server, params["code"]?.let { PairingCode.format(it) }, params["pin"]?.takeIf { it.isNotBlank() })
    }
}
