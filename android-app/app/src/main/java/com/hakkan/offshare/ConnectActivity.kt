package com.hakkan.offshare

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

/** First screen: type a desktop address or scan its QR to connect. */
class ConnectActivity : AppCompatActivity() {

    private lateinit var prefs: android.content.SharedPreferences
    private lateinit var recentContainer: LinearLayout
    private lateinit var input: EditText

    private val scanLauncher = registerForActivityResult(ScanContract()) { result ->
        result.contents?.let { connectTo(it) }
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
    }

    private fun normalize(raw: String): String {
        var url = raw.trim()
        if (!url.startsWith("http://") && !url.startsWith("https://")) url = "http://$url"
        return url.trimEnd('/')
    }

    private fun connectTo(raw: String) {
        val url = normalize(raw)
        saveRecent(url)
        startActivity(Intent(this, WebActivity::class.java).putExtra("url", url))
    }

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
