package com.hakkan.offshare

import android.content.Intent
import android.os.Bundle
import android.view.View
import androidx.appcompat.app.AppCompatActivity

/** Choose whether to Host a session (this phone serves) or Join one. */
class ChooseActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_choose)
        findViewById<View>(R.id.hostCard).setOnClickListener {
            startActivity(Intent(this, HostActivity::class.java))
        }
        findViewById<View>(R.id.joinCard).setOnClickListener {
            startActivity(Intent(this, ConnectActivity::class.java))
        }
    }
}
