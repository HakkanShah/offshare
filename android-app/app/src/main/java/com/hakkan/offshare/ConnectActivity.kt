package com.hakkan.offshare

import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.net.HttpURLConnection
import java.net.URL

/** Join screen: scan a QR (auto-joins a hotspot if present) or type an address. */
class ConnectActivity : AppCompatActivity() {

    private lateinit var prefs: android.content.SharedPreferences
    private lateinit var recentContainer: LinearLayout
    private lateinit var input: EditText
    private var busy = false
    private var pendingJoin: Triple<String, String, String>? = null

    private val scanLauncher = registerForActivityResult(ScanContract()) { result ->
        result.contents?.let { handleScanned(it) }
    }

    // Resume a pending hotspot-join after the user toggles Wi-Fi in settings.
    private val settingsReturn = registerForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult()
    ) {
        pendingJoin?.let { (s, p, u) -> pendingJoin = null; joinHotspotAndConnect(s, p, u) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_connect)
        prefs = getSharedPreferences("offshare", MODE_PRIVATE)
        input = findViewById(R.id.addressInput)
        recentContainer = findViewById(R.id.recentContainer)

        findViewById<Button>(R.id.connectBtn).setOnClickListener {
            val text = input.text.toString().trim()
            if (text.isNotEmpty()) connectTo(text)
        }
        findViewById<Button>(R.id.scanBtn).setOnClickListener {
            val opts = ScanOptions()
                .setPrompt("Scan the OffShare QR code")
                .setBeepEnabled(false)
                .setOrientationLocked(true)
                .setCaptureActivity(PortraitCaptureActivity::class.java)
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            scanLauncher.launch(opts)
        }
    }

    override fun onResume() {
        super.onResume()
        renderRecents()
        Discovery.startListening(this) { devices -> renderNearby(devices) }
    }

    override fun onPause() {
        super.onPause()
        Discovery.stopListening()
    }

    private fun renderNearby(devices: List<Discovery.Dev>) {
        val container = findViewById<LinearLayout>(R.id.nearbyContainer)
        findViewById<View>(R.id.nearbyLabel).visibility = if (devices.isEmpty()) View.GONE else View.VISIBLE
        container.removeAllViews()
        for (d in devices) {
            val row = TextView(this).apply {
                text = "  ●   ${d.name}      ${d.ip}"
                textSize = 15f
                setPadding(dp(16), dp(15), dp(16), dp(15))
                setTextColor(0xFFEDEFF3.toInt())
                setBackgroundResource(R.drawable.bg_recent)
                setOnClickListener { connectTo("http://${d.ip}:${d.port}") }
            }
            val lp = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8) }
            container.addView(row, lp)
        }
    }

    /** Route a scanned QR: hotspot payload → auto-join; otherwise a plain URL. */
    private fun handleScanned(contents: String) {
        if (contents.startsWith("OFFSHARE1|")) {
            val parts = contents.split("|")
            if (parts.size >= 4) { joinHotspotAndConnect(parts[1], parts[2], parts[3]); return }
        }
        connectTo(contents)
    }

    private fun normalize(raw: String): String {
        var url = raw.trim()
        if (!url.startsWith("http://") && !url.startsWith("https://")) url = "http://$url"
        return url.trimEnd('/')
    }

    private fun connectTo(raw: String) {
        if (busy) return
        val url = normalize(raw)
        saveRecent(url)
        toast("Checking connection…")
        busy = true
        // Route our traffic over Wi-Fi first — hotspots have no internet, so
        // Android otherwise sends the LAN request over mobile data and it
        // "loads forever". Best-effort; preflight still runs regardless.
        WifiConnect.bindWifi(this, 4000L) { _ ->
            preflight(url) { ok ->
                busy = false
                if (ok) open(url) else toast(unreachableMessage())
            }
        }
    }

    private fun joinHotspotAndConnect(ssid: String, pass: String, url: String) {
        if (busy) return
        if (!Reqs.wifiOn(this)) {
            pendingJoin = Triple(ssid, pass, url)
            androidx.appcompat.app.AlertDialog.Builder(this)
                .setTitle("Turn on Wi-Fi")
                .setMessage("Wi-Fi must be ON to join the other device's hotspot. Turn it on, then come back.")
                .setCancelable(false)
                .setPositiveButton("Open settings") { _, _ -> settingsReturn.launch(Reqs.wifiPanel()) }
                .setNegativeButton("Cancel") { _, _ -> pendingJoin = null }
                .show()
            return
        }
        busy = true
        toast("Joining “$ssid”… approve the Wi-Fi request if asked.")
        WifiConnect.join(this, ssid, pass, 20000) { ok, msg ->
            if (!ok) { busy = false; toast(msg); return@join }
            saveRecent(url)
            preflight(url) { reachable ->
                busy = false
                if (reachable) open(url)
                else toast("Joined the hotspot but couldn't reach the host. Make sure it's still hosting.")
            }
        }
    }

    private fun open(url: String) {
        startActivity(Intent(this, WebActivity::class.java).putExtra("url", url))
    }

    /** Quick reachability probe so we can show a helpful error instead of a blank WebView. */
    private fun preflight(url: String, onResult: (Boolean) -> Unit) {
        Thread {
            var ok = false
            try {
                val conn = URL("$url/api/info").openConnection() as HttpURLConnection
                conn.connectTimeout = 4000
                conn.readTimeout = 4000
                conn.requestMethod = "GET"
                ok = conn.responseCode in 200..299
                conn.disconnect()
            } catch (_: Exception) { ok = false }
            runOnUiThread { onResult(ok) }
        }.start()
    }

    private fun unreachableMessage(): String {
        val cm = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) }
        val cellularOnly = caps != null &&
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) &&
            !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
        return if (cellularOnly)
            "You're on mobile data. Join the other device's Wi-Fi or hotspot (or scan its hotspot QR), then try again."
        else
            "Can't reach that device. Make sure it's hosting and both are on the same network."
    }

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_LONG).show()

    private fun recents(): MutableList<String> {
        val csv = prefs.getString("recents", "") ?: ""
        return if (csv.isEmpty()) mutableListOf() else csv.split("\n").toMutableList()
    }

    private fun saveRecent(url: String) {
        val list = recents()
        list.remove(url)
        list.add(0, url)
        while (list.size > 6) list.removeAt(list.size - 1)
        prefs.edit().putString("recents", list.joinToString("\n")).apply()
    }

    private fun renderRecents() {
        recentContainer.removeAllViews()
        val list = recents()
        findViewById<View>(R.id.recentLabel).visibility = if (list.isEmpty()) View.GONE else View.VISIBLE
        for (url in list) {
            val row = TextView(this).apply {
                text = url.removePrefix("http://")
                textSize = 16f
                setPadding(dp(16), dp(14), dp(16), dp(14))
                setTextColor(0xFFEDEFF3.toInt())
                setBackgroundResource(R.drawable.bg_recent)
                setOnClickListener { connectTo(url) }
            }
            val lp = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8) }
            recentContainer.addView(row, lp)
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
