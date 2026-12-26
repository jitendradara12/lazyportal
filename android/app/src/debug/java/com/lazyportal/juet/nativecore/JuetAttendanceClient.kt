package com.lazyportal.juet.nativecore

import android.content.Context
import android.util.Base64
import com.lazyportal.juet.officialportal.PortalPolicy
import com.lazyportal.juet.officialportal.PortalTls
import com.lazyportal.juet.officialportal.PortalTransport
import org.json.JSONObject
import java.io.IOException
import java.nio.charset.StandardCharsets
import java.util.UUID

/**
 * Direct native JUET attendance reader reusing the existing pinned PortalPolicy,
 * PortalTls (GoDaddy G2 chain completion), and PortalTransport stack.
 */
class JuetAttendanceClient(
    private val transport: PortalTransport,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) {
    fun fetchLatestAttendance(token: String, instituteId: String): AttendanceSnapshot {
        val regBody = JSONObject().put("instituteid", instituteId).toString()
        val regJson = post(
            path = "/StudentClassAttendance/getstudentInforegistrationforattendence",
            token = token,
            body = regBody,
            encrypt = false,
        )
        val (styNumber, semesters) = AttendanceParser.parseRegistrations(regJson)
        val primary = semesters.firstOrNull()
            ?: return AttendanceSnapshot(null, emptyList(), nowMillis())

        val primaryRows = fetchRows(token, instituteId, styNumber, primary)
        if (primaryRows.isNotEmpty() || semesters.size < 2) {
            return AttendanceSnapshot(primary, primaryRows, nowMillis())
        }
        val fallback = semesters[1]
        val fallbackRows = runCatching { fetchRows(token, instituteId, styNumber, fallback) }.getOrNull()
        return if (!fallbackRows.isNullOrEmpty()) {
            AttendanceSnapshot(fallback, fallbackRows, nowMillis())
        } else {
            AttendanceSnapshot(primary, primaryRows, nowMillis())
        }
    }

    private fun fetchRows(
        token: String,
        instituteId: String,
        styNumber: String?,
        semester: Semester,
    ): List<SubjectAttendance> {
        val payload = JSONObject()
            .put("instituteid", instituteId)
            .put("stynumber", styNumber ?: JSONObject.NULL)
            .put("registrationid", semester.registrationId)
            .put("registrationcode", semester.registrationCode)
            .toString()
        val json = post(
            path = "/StudentClassAttendance/getstudentattendancedetail",
            token = token,
            body = payload,
            encrypt = true,
        )
        return AttendanceParser.parseOverviewRows(json)
    }

    private fun post(path: String, token: String, body: String, encrypt: Boolean): JSONObject {
        val now = nowMillis()
        val localName = JuetCrypto.makeLocalName(now)
        val wireBody = if (encrypt) JuetCrypto.encrypt(body, now) else body
        val headers = JSONObject()
            .put("authorization", "Bearer $token")
            .put("localname", localName.encrypted)
            .put("content-type", if (encrypt) "text/plain" else "application/json")
            .put("accept", "application/json")
        val request = JSONObject()
            .put("id", "native:${UUID.randomUUID()}")
            .put("method", "POST")
            .put("path", path)
            .put("headers", headers)
            .put("body", wireBody)
        val reply = transport.api(request)
        val status = reply.optInt("status", 0)
        val rawBytes = Base64.decode(reply.optString("body", ""), Base64.DEFAULT)
        val text = String(rawBytes, StandardCharsets.UTF_8)
        if (status == 401 || status == 403) throw IOException("Session expired. Sign in again.")
        if (status !in 200..299) throw IOException("Portal returned HTTP $status.")
        if (text.isBlank()) throw IOException("Portal returned an empty response.")
        return JSONObject(text)
    }

    companion object {
        fun create(context: Context): JuetAttendanceClient {
            val policy = PortalPolicy.load(context.applicationContext, "portal-api-policy.json")
            val tls = PortalTls(context.applicationContext, policy)
            return JuetAttendanceClient(PortalTransport(policy, tls))
        }
    }
}
