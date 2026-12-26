package com.lazyportal.juet.nativecore

import java.nio.charset.StandardCharsets
import java.util.Calendar
import java.util.TimeZone
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Pure Kotlin port of packages/core/src/crypto.js.
 * Works identically on Android API 24+ and plain JVM unit tests without Robolectric.
 */
object JuetCrypto {
    const val IV: String = "dcek9wb8frty1pnm"
    // Exact alphabet from packages/core/src/crypto.js (deliberately omits Y and j).
    private const val ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXTZabcdefghiklmnopqrstuvwxyz"
    private val IST = TimeZone.getTimeZone("Asia/Kolkata")
    private val IV_SPEC = IvParameterSpec(IV.toByteArray(StandardCharsets.UTF_8))

    data class IstParts(val day: String, val month: String, val yy: String, val dow: String)
    data class LocalName(val plain: String, val encrypted: String)

    fun getIstParts(epochMillis: Long = System.currentTimeMillis()): IstParts {
        val cal = Calendar.getInstance(IST)
        cal.timeInMillis = epochMillis
        val day = cal.get(Calendar.DAY_OF_MONTH).toString().padStart(2, '0')
        val month = (cal.get(Calendar.MONTH) + 1).toString().padStart(2, '0')
        val yy = (cal.get(Calendar.YEAR) % 100).toString().padStart(2, '0')
        // Calendar.SUNDAY == 1 -> JS Date.getDay() == 0.
        val dow = (cal.get(Calendar.DAY_OF_WEEK) - 1).toString()
        return IstParts(day = day, month = month, yy = yy, dow = dow)
    }

    /** Date-derived 16-char AES-128 key in IST. Pure and deterministic. */
    fun generateValue(epochMillis: Long = System.currentTimeMillis()): String {
        val (day, month, yy, dow) = getIstParts(epochMillis)
        return "qa8y${day[0]}${month[0]}${yy[0]}$dow${day[1]}${month[1]}${yy[1]}ty1pn"
    }

    fun encrypt(plainText: String, epochMillis: Long = System.currentTimeMillis()): String {
        val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
        val key = SecretKeySpec(generateValue(epochMillis).toByteArray(StandardCharsets.UTF_8), "AES")
        cipher.init(Cipher.ENCRYPT_MODE, key, IV_SPEC)
        return Base64Codec.encode(cipher.doFinal(plainText.toByteArray(StandardCharsets.UTF_8)))
    }

    fun decrypt(cipherB64: String, epochMillis: Long = System.currentTimeMillis()): String {
        val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
        val key = SecretKeySpec(generateValue(epochMillis).toByteArray(StandardCharsets.UTF_8), "AES")
        cipher.init(Cipher.DECRYPT_MODE, key, IV_SPEC)
        return String(cipher.doFinal(Base64Codec.decode(cipherB64)), StandardCharsets.UTF_8)
    }

    /** Per-request LocalName header value: rand4 + date7 + rand5 (16 chars), encrypted. */
    fun makeLocalName(
        epochMillis: Long = System.currentTimeMillis(),
        random: () -> Double = { Math.random() },
    ): LocalName {
        fun pick(): Char = ALPHABET[(random() * ALPHABET.length).toInt().coerceIn(0, ALPHABET.lastIndex)]
        val head = CharArray(4) { pick() }.concatToString()
        val tail = CharArray(5) { pick() }.concatToString()
        val plain = "$head${generateValue(epochMillis).substring(4, 11)}$tail"
        return LocalName(plain = plain, encrypted = encrypt(plain, epochMillis))
    }
}

/**
 * Minimal RFC 4648 Base64 codec so JuetCrypto stays free of java.util.Base64 (API 26+)
 * and android.util.Base64 (unavailable in plain JVM tests).
 */
internal object Base64Codec {
    private const val CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    private val LOOKUP = IntArray(128) { -1 }.apply {
        CHARS.forEachIndexed { idx, ch -> this[ch.code] = idx }
        this['='.code] = 0
    }

    fun encode(data: ByteArray): String {
        val out = StringBuilder(((data.size + 2) / 3) * 4)
        var i = 0
        while (i < data.size) {
            val b0 = data[i].toInt() and 0xFF
            val hasB1 = i + 1 < data.size
            val hasB2 = i + 2 < data.size
            val b1 = if (hasB1) data[i + 1].toInt() and 0xFF else 0
            val b2 = if (hasB2) data[i + 2].toInt() and 0xFF else 0
            val triple = (b0 shl 16) or (b1 shl 8) or b2
            out.append(CHARS[(triple ushr 18) and 0x3F])
            out.append(CHARS[(triple ushr 12) and 0x3F])
            out.append(if (hasB1) CHARS[(triple ushr 6) and 0x3F] else '=')
            out.append(if (hasB2) CHARS[triple and 0x3F] else '=')
            i += 3
        }
        return out.toString()
    }

    fun decode(encoded: String): ByteArray {
        val clean = buildString(encoded.length) {
            for (ch in encoded) if (!ch.isWhitespace()) append(ch)
        }
        require(clean.length % 4 == 0) { "Invalid Base64 length" }
        if (clean.isEmpty()) return ByteArray(0)
        val padding = when {
            clean.endsWith("==") -> 2
            clean.endsWith("=") -> 1
            else -> 0
        }
        val out = ByteArray((clean.length / 4) * 3 - padding)
        var o = 0
        var i = 0
        while (i < clean.length) {
            val c0 = decodeChar(clean[i])
            val c1 = decodeChar(clean[i + 1])
            val c2 = decodeChar(clean[i + 2])
            val c3 = decodeChar(clean[i + 3])
            val triple = (c0 shl 18) or (c1 shl 12) or (c2 shl 6) or c3
            if (o < out.size) out[o++] = ((triple ushr 16) and 0xFF).toByte()
            if (o < out.size) out[o++] = ((triple ushr 8) and 0xFF).toByte()
            if (o < out.size) out[o++] = (triple and 0xFF).toByte()
            i += 4
        }
        return out
    }

    private fun decodeChar(ch: Char): Int {
        val value = if (ch.code < LOOKUP.size) LOOKUP[ch.code] else -1
        require(value >= 0) { "Invalid Base64 character" }
        return value
    }
}
