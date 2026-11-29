package app.custos.agent.domain

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

object IsoTime {
    private val FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)
    fun format(epochMillis: Long): String = FMT.format(Instant.ofEpochMilli(epochMillis))
    fun parseOrNull(s: String?): Long? = try { s?.let { Instant.parse(it).toEpochMilli() } } catch (_: Exception) { null }
}
