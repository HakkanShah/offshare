package com.hakkan.offshare

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiNetworkSpecifier
import android.os.Build
import android.os.Handler
import android.os.Looper

/**
 * Client-side auto-join: connects this phone to a specific Wi-Fi network
 * (the host's hotspot) using its SSID + passphrase, then binds the app's
 * traffic to it so the host becomes reachable — no manual Wi-Fi step.
 */
object WifiConnect {
    private var cm: ConnectivityManager? = null
    private var callback: ConnectivityManager.NetworkCallback? = null

    fun join(ctx: Context, ssid: String, pass: String, timeoutMs: Long, onResult: (Boolean, String) -> Unit) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            onResult(false, "Auto-join needs Android 10+. Open Wi-Fi settings, join “$ssid”, then tap Connect.")
            return
        }
        release() // clear any previous binding
        val manager = ctx.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        cm = manager

        val specifier = WifiNetworkSpecifier.Builder()
            .setSsid(ssid)
            .setWpa2Passphrase(pass)
            .build()
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) // hotspot has no internet
            .setNetworkSpecifier(specifier)
            .build()

        val handler = Handler(Looper.getMainLooper())
        var settled = false
        val timeout = Runnable {
            if (settled) return@Runnable
            settled = true
            release()
            onResult(false, "Couldn't join the hotspot (timed out). Approve the Wi-Fi request or try again.")
        }

        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                if (settled) return
                settled = true
                handler.removeCallbacks(timeout)
                try { manager.bindProcessToNetwork(network) } catch (_: Exception) {}
                onResult(true, "Connected to hotspot")
            }
            override fun onUnavailable() {
                if (settled) return
                settled = true
                handler.removeCallbacks(timeout)
                release()
                onResult(false, "Couldn't join the hotspot. Approve the Wi-Fi request, or connect manually.")
            }
        }
        callback = cb
        try {
            manager.requestNetwork(request, cb)
            handler.postDelayed(timeout, timeoutMs)
        } catch (e: Exception) {
            settled = true
            onResult(false, "Wi-Fi join failed: ${e.message}")
        }
    }

    /**
     * Bind the app's traffic to the CURRENT Wi-Fi network (even if it has no
     * internet, e.g. a hotspot). Without this, Android routes LAN requests over
     * mobile data and the host is unreachable ("loads forever"). No user prompt.
     */
    fun bindWifi(ctx: Context, timeoutMs: Long, onResult: (Boolean) -> Unit) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) { onResult(false); return }
        release()
        val manager = ctx.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        cm = manager
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        val handler = Handler(Looper.getMainLooper())
        var settled = false
        val timeout = Runnable { if (!settled) { settled = true; onResult(false) } }
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                if (settled) return
                settled = true; handler.removeCallbacks(timeout)
                try { manager.bindProcessToNetwork(network) } catch (_: Exception) {}
                onResult(true)
            }
            override fun onUnavailable() {
                if (settled) return
                settled = true; handler.removeCallbacks(timeout); onResult(false)
            }
        }
        callback = cb
        try { manager.requestNetwork(request, cb); handler.postDelayed(timeout, timeoutMs) }
        catch (e: Exception) { settled = true; onResult(false) }
    }

    /** Unbind + drop the requested network. Call when leaving the shared session. */
    fun release() {
        try { callback?.let { cm?.unregisterNetworkCallback(it) } } catch (_: Exception) {}
        try { cm?.bindProcessToNetwork(null) } catch (_: Exception) {}
        callback = null
    }
}
