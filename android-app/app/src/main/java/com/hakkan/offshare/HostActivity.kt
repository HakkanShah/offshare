package com.hakkan.offshare

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.ImageView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton
import com.google.zxing.BarcodeFormat
import com.journeyapps.barcodescanner.BarcodeEncoder

/** Host screen: shows the QR/address others scan, and can create a Wi-Fi hotspot. */
class HostActivity : AppCompatActivity() {

    private val port get() = HostService.PORT

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { startHotspot() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_host)

        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7)
        }

        // Start (or keep) the foreground host server.
        ContextCompat.startForegroundService(this, Intent(this, HostService::class.java))

        showWifiMode()

        findViewById<TextView>(R.id.hostUrl).setOnClickListener {
            copy("http://${Net.lanIp()}:$port")
        }
        findViewById<MaterialButton>(R.id.hotspotBtn).setOnClickListener { requestHotspot() }
        findViewById<Button>(R.id.openBtn).setOnClickListener {
            startActivity(Intent(this, WebActivity::class.java).putExtra("url", "http://127.0.0.1:$port"))
        }
        findViewById<MaterialButton>(R.id.stopBtn).setOnClickListener {
            Hotspot.stop()
            stopService(Intent(this, HostService::class.java))
            finish()
        }
    }

    /** Default: assume both devices share a Wi-Fi. QR = plain URL. */
    private fun showWifiMode() {
        val url = "http://${Net.lanIp()}:$port"
        findViewById<TextView>(R.id.hostUrl).text = url.removePrefix("http://")
        renderQr(url)
    }

    private fun requestHotspot() {
        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.NEARBY_WIFI_DEVICES) != PackageManager.PERMISSION_GRANTED)
                needed.add(Manifest.permission.NEARBY_WIFI_DEVICES)
        }
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            needed.add(Manifest.permission.ACCESS_FINE_LOCATION)
        if (needed.isEmpty()) startHotspot() else permLauncher.launch(needed.toTypedArray())
    }

    private fun startHotspot() {
        Toast.makeText(this, "Starting hotspot…", Toast.LENGTH_SHORT).show()
        Hotspot.start(this) { creds, msg ->
            if (creds == null) {
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                return@start
            }
            val ip = Net.lanIp()
            val url = "http://$ip:$port"
            findViewById<TextView>(R.id.hostUrl).text = "$ip:$port"
            findViewById<TextView>(R.id.hotspotInfo).apply {
                text = "Wi-Fi: ${creds.ssid}\nPassword: ${creds.pass}"
                visibility = android.view.View.VISIBLE
            }
            findViewById<MaterialButton>(R.id.hotspotBtn).text = getString(R.string.hotspot_on)
            // QR carries credentials so the other phone auto-joins, then the URL.
            renderQr("OFFSHARE1|${creds.ssid}|${creds.pass}|$url")
            Toast.makeText(this, "Hotspot ready. On the other phone tap “Scan or enter a code”.", Toast.LENGTH_LONG).show()
        }
    }

    private fun renderQr(payload: String) {
        try {
            val bmp: Bitmap = BarcodeEncoder().encodeBitmap(payload, BarcodeFormat.QR_CODE, 600, 600)
            findViewById<ImageView>(R.id.hostQr).setImageBitmap(bmp)
        } catch (_: Exception) {}
    }

    private fun copy(text: String) {
        val cm = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText("OffShare", text))
        Toast.makeText(this, "Address copied", Toast.LENGTH_SHORT).show()
    }
}
