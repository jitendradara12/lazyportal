package com.lazyportal.juet.nativecore

import org.junit.Assert.assertEquals
import org.junit.Test
import java.text.SimpleDateFormat
import java.util.TimeZone

class JuetCryptoTest {
    private fun utcMillis(iso: String): Long =
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'").apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }.parse(iso)!!.time

    private data class GoldenVector(
        val iso: String,
        val day: String,
        val month: String,
        val yy: String,
        val dow: String,
        val key: String,
        val encryptedSample: String,
        val localPlain: String,
        val localEncrypted: String,
    )

    // Generated directly by Node running packages/core/src/crypto.js.
    private val vectors = listOf(
        GoldenVector(
            iso = "2026-12-26T15:50:00Z",
            day = "26", month = "12", yy = "26", dow = "6",
            key = "qa8y2126626ty1pn",
            encryptedSample = "Wfx9Hxw9Vb/C17bA0j+5prC3DikZHfI9Gs4Ppw3SFvv6kZl9lSPe+rG6qRZSWJXM",
            localPlain = "7777212662677777",
            localEncrypted = "C7+uTVQh4voNQ9tFSryYQFnR9lr0bZMDs2zZVCwb2s8=",
        ),
        GoldenVector(
            iso = "2026-12-31T18:29:59Z",
            day = "31", month = "12", yy = "26", dow = "4",
            key = "qa8y3124126ty1pn",
            encryptedSample = "FIRdBksgdZUUGc/9fEqe9BjsgnGqsXY5JDOfQiqz6fYWTiL3Ekz7zdFH/G+VaiDB",
            localPlain = "7777312412677777",
            localEncrypted = "fBCAoiPiAOdAyZyaDZNV+0TV5DxvnIaBuwTw4YVafSk=",
        ),
        GoldenVector(
            iso = "2026-12-31T18:30:00Z",
            day = "01", month = "01", yy = "27", dow = "5",
            key = "qa8y0025117ty1pn",
            encryptedSample = "QaE6RaKmOSXveL+WS5Yjut8iiBjuz0+QM0kXd/qZgxHbvH8J1Y8mhZ0RR9Cw6w5X",
            localPlain = "7777002511777777",
            localEncrypted = "Ua/1g6GChzjuEo3fubzFoUzIuiBMrq4uSFjXRLjFK+0=",
        ),
    )

    @Test
    fun matchesCoreJsAcrossIstYearEndRollover() {
        val sample = """{"instituteid":"INST1","registrationid":"SEM1"}"""
        for (vector in vectors) {
            val now = utcMillis(vector.iso)
            assertEquals(
                JuetCrypto.IstParts(vector.day, vector.month, vector.yy, vector.dow),
                JuetCrypto.getIstParts(now),
            )
            assertEquals(vector.key, JuetCrypto.generateValue(now))
            assertEquals(vector.encryptedSample, JuetCrypto.encrypt(sample, now))
            assertEquals(sample, JuetCrypto.decrypt(vector.encryptedSample, now))

            val localName = JuetCrypto.makeLocalName(now) { 0.123456 }
            assertEquals(vector.localPlain, localName.plain)
            assertEquals(vector.localEncrypted, localName.encrypted)
            assertEquals(vector.localPlain, JuetCrypto.decrypt(localName.encrypted, now))
        }
    }

    @Test
    fun base64CodecRoundTripsAllPaddingLengths() {
        for (input in listOf("", "a", "ab", "abc", "abcd", "JUET Lazyportal 2026!")) {
            val bytes = input.toByteArray()
            val encoded = Base64Codec.encode(bytes)
            assertEquals(input, String(Base64Codec.decode(encoded)))
        }
    }
}
