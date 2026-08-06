package com.hakkan.offshare

import android.content.Intent
import android.os.Bundle
import android.view.View
import androidx.appcompat.app.AppCompatActivity

/** Onboarding shown once for new users; returning users skip straight to Choose. */
class SplashActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("offshare", MODE_PRIVATE)

        // Returning user → go straight to the connect screen, no onboarding.
        if (prefs.getBoolean("onboarded", false)) {
            startActivity(Intent(this, ChooseActivity::class.java))
            finish()
            return
        }

        setContentView(R.layout.activity_splash)
        findViewById<View>(R.id.getStartedBtn).setOnClickListener {
            prefs.edit().putBoolean("onboarded", true).apply()
            startActivity(Intent(this, ChooseActivity::class.java))
            finish()
        }
    }
}
