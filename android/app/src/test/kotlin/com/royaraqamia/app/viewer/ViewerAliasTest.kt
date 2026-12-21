package com.royaraqamia.app.viewer

import android.app.Application
import android.content.ComponentName
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class ViewerAliasTest {
    @Test
    fun `the universal chooser alias is off by default and toggles without killing the app`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val component = ComponentName(context.packageName, ViewerAlias.COMPONENT)
        context.packageManager.setComponentEnabledSetting(
            component,
            android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
            android.content.pm.PackageManager.DONT_KILL_APP,
        )
        assertFalse(ViewerAlias.isEnabled(context))

        assertTrue(ViewerAlias.setEnabled(context, true))
        assertTrue(ViewerAlias.isEnabled(context))

        assertTrue(ViewerAlias.setEnabled(context, false))
        assertFalse(ViewerAlias.isEnabled(context))
    }
}
