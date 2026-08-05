package com.hakkan.offshare

import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper

/**
 * Wraps Android's LocalOnlyHotspot so the host phone can create a private
 * Wi-Fi network (no router / no internet needed) that other phones auto-join —
 * the SHAREit/Xender approach. Credentials are readable so we can put them in a QR.
 */
object Hotspot {
    data class Creds(val ssid: String, val pass: String)

    private var reservation: WifiManager.LocalOnlyHotspotReservation? = null

    fun isActive() = reservation != null

    fun start(ctx: Context, onResult: (Creds?, String) -> Unit) {
        val wifi = ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        try {
            wifi.startLocalOnlyHotspot(object : WifiManager.LocalOnlyHotspotCallback() {
                override fun onStarted(res: WifiManager.LocalOnlyHotspotReservation) {
                    reservation = res
                    val creds = readCreds(res)
                    if (creds != null) onResult(creds, "ok")
                    else onResult(null, "Hotspot started but this phone won't share its password. Use “same Wi-Fi” mode instead.")
                }

                override fun onFailed(reason: Int) {
                    reservation = null
                    val why = when (reason) {
                        // LocalOnlyHotspotCallback reason codes
                        1 -> "no Wi-Fi channel available"
                        2 -> "a general Wi-Fi error"
                        3 -> "Wi-Fi is off or a personal hotspot is already on"
                        4 -> "hotspots are disabled on this phone"
                        else -> "an unknown error"
                    }
                    onResult(null, "Couldn't start the hotspot ($why). Turn Wi-Fi ON, turn OFF any personal hotspot, then try again — or use “same Wi-Fi” mode.")
                }
            }, Handler(Looper.getMainLooper()))
        } catch (e: SecurityException) {
            onResult(null, "Location permission is required to create a hotspot.")
        } catch (e: Exception) {
            onResult(null, "Hotspot error: ${e.message}")
        }
    }

    @Suppress("DEPRECATION")
    private fun readCreds(res: WifiManager.LocalOnlyHotspotReservation): Creds? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val ssid = res.softApConfiguration.ssid?.trim('"')
                val pass = res.softApConfiguration.passphrase
                if (ssid.isNullOrBlank() || pass.isNullOrBlank()) null else Creds(ssid, pass)
            } else {
                val c = res.wifiConfiguration
                val ssid = c?.SSID?.trim('"')
                val pass = c?.preSharedKey?.trim('"')
                if (ssid.isNullOrBlank() || pass.isNullOrBlank()) null else Creds(ssid, pass)
            }
        } catch (e: Exception) { null }
    }

    fun stop() {
        try { reservation?.close() } catch (_: Exception) {}
        reservation = null
    }
}
