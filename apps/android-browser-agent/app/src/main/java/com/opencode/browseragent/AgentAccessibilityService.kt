package com.opencode.browseragent

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent

class AgentAccessibilityService : AccessibilityService() {
    override fun onAccessibilityEvent(event: AccessibilityEvent?) { /* تعامل فقط از طریق فرمان‌های تأییدشده عامل انجام می‌شود. */ }
    override fun onInterrupt() {}
    companion object {
        @Volatile var instance: AgentAccessibilityService? = null
            private set
    }
    override fun onServiceConnected() { super.onServiceConnected(); instance = this }
    override fun onDestroy() { if (instance === this) instance = null; super.onDestroy() }
}
