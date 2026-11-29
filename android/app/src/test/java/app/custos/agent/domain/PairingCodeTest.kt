package app.custos.agent.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingCodeTest {
    @Test
    fun `normalises dashes spaces and case`() {
        assertEquals("K7Q29MZX", PairingCode.normalise(" k7q2-9mzx "))
        assertEquals("K7Q29MZX", PairingCode.normalise("K7Q2 9MZX"))
        assertEquals("K7Q2-9MZX", PairingCode.format("k7q29mzx"))
    }

    @Test
    fun `rejects invalid alphabet and length`() {
        assertNull(PairingCode.normalise("K7Q2-9MZ")) // 7 chars
        assertNull(PairingCode.normalise("K7Q2-9MZX1"))
        assertNull(PairingCode.normalise("K0Q2-9MZX")) // 0 not allowed
        assertNull(PairingCode.normalise("K1Q2-9MZX")) // 1 not allowed
        assertNull(PairingCode.normalise(""))
    }

    @Test
    fun `server url normalisation`() {
        assertEquals(ServerUrlResult.Ok("https://custos.example/api/v1"), ServerUrl.normalise("custos.example", false))
        assertEquals(ServerUrlResult.Ok("https://custos.example/api/v1"), ServerUrl.normalise("https://Custos.Example/", false))
        assertEquals(ServerUrlResult.Ok("https://custos.example/api/v1"), ServerUrl.normalise("https://custos.example/api/v1/", false))
        assertEquals(ServerUrlResult.Ok("https://custos.example:8443/x/api/v1"), ServerUrl.normalise("https://custos.example:8443/x/api", false))
        assertEquals(ServerUrlResult.InsecureNotAllowed, ServerUrl.normalise("http://custos.example", false))
        assertEquals(ServerUrlResult.Ok("http://10.0.2.2:3000/api/v1"), ServerUrl.normalise("http://10.0.2.2:3000", true))
        assertEquals(ServerUrlResult.Invalid, ServerUrl.normalise("ftp://x", true))
        assertEquals(ServerUrlResult.Invalid, ServerUrl.normalise("   ", true))
    }

    @Test
    fun `parses enroll deep link`() {
        val l = EnrollLinkParser.parse("custos://enroll?server=https%3A%2F%2Fcustos.example%2Fapi%2Fv1&code=k7q29mzx")!!
        assertEquals("https://custos.example/api/v1", l.server)
        assertEquals("K7Q2-9MZX", l.code)
        assertNull(l.pin)
        val p = EnrollLinkParser.parse("custos://enroll?server=https://h&code=K7Q2-9MZX&pin=sha256%2FAAAA%3D")!!
        assertEquals("sha256/AAAA=", p.pin)
        assertNull(EnrollLinkParser.parse("https://enroll?server=x"))
        assertNull(EnrollLinkParser.parse("custos://enroll?code=K7Q29MZX"))
        assertNull(EnrollLinkParser.parse("custos://other?server=x"))
    }
}
