package app.custos.agent.domain

import java.security.MessageDigest
import java.util.UUID

/**
 * clientEventId generation. Random v4 for one-off events; for events that may be re-derived
 * from the OS on a later collection run (usage sessions) we derive a stable id from a key so the
 * server's `(deviceId, clientEventId)` idempotency de-duplicates them. The derived id keeps the
 * RFC 4122 version-4 / variant bits so it validates as a UUID v4.
 */
object DeterministicIds {
    fun random(): String = UUID.randomUUID().toString()

    fun fromKey(key: String): String {
        val h = MessageDigest.getInstance("SHA-256").digest(key.toByteArray(Charsets.UTF_8)).copyOf(16)
        h[6] = ((h[6].toInt() and 0x0f) or 0x40).toByte()
        h[8] = ((h[8].toInt() and 0x3f) or 0x80).toByte()
        var msb = 0L
        var lsb = 0L
        for (i in 0 until 8) msb = (msb shl 8) or (h[i].toLong() and 0xff)
        for (i in 8 until 16) lsb = (lsb shl 8) or (h[i].toLong() and 0xff)
        return UUID(msb, lsb).toString()
    }

    fun sha256Hex(input: String): String =
        MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
}
