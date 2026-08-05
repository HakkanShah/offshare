package com.hakkan.offshare

import android.content.Intent
import android.os.Bundle
import android.view.View
import androidx.appcompat.app.AppCompatActivity

/** Landing screen shown on launch; "Get Started" opens the connect screen. */
class SplashActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_splash)
        findViewById<View>(R.id.getStartedBtn).setOnClickListener {
            startActivity(Intent(this, ConnectActivity::class.java))
        }
    }
}
