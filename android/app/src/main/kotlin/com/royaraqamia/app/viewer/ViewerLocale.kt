package com.royaraqamia.app.viewer

import android.content.Context
import android.content.res.Configuration
import androidx.compose.ui.unit.LayoutDirection
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Date
import java.util.Locale
import androidx.annotation.StringRes
import com.royaraqamia.app.R

/** The language the viewer actually draws after resolving its preference. */
enum class ResolvedViewerLanguage {
    ARABIC,
    ENGLISH,
}

object ViewerLocale {
    private val ARABIC = Locale.forLanguageTag("ar-SY-u-nu-latn")
    private val ENGLISH = Locale.forLanguageTag("en-US")

    fun resolve(preference: ViewerLanguage, system: Locale = Locale.getDefault()): ResolvedViewerLanguage =
        when (preference) {
            ViewerLanguage.ARABIC -> ResolvedViewerLanguage.ARABIC
            ViewerLanguage.ENGLISH -> ResolvedViewerLanguage.ENGLISH
            ViewerLanguage.SYSTEM -> {
                val language = system.language.lowercase()
                if (language == "en") ResolvedViewerLanguage.ENGLISH else ResolvedViewerLanguage.ARABIC
            }
        }

    fun locale(language: ResolvedViewerLanguage): Locale =
        if (language == ResolvedViewerLanguage.ARABIC) ARABIC else ENGLISH

    fun direction(language: ResolvedViewerLanguage): LayoutDirection =
        if (language == ResolvedViewerLanguage.ARABIC) LayoutDirection.Rtl else LayoutDirection.Ltr

    fun localizedContext(context: Context, language: ResolvedViewerLanguage): Context {
        val configuration = Configuration(context.resources.configuration)
        configuration.setLocale(locale(language))
        return context.createConfigurationContext(configuration)
    }

    /**
     * A short human size with ASCII digits and a localised unit. The caller
     * formats the unit resource; this returns the numeric part and the unit key.
     */
    fun byteParts(bytes: Long, language: ResolvedViewerLanguage): Pair<String, SizeUnit> {
        val absolute = bytes.coerceAtLeast(0)
        val (divisor, unit) =
            when {
                absolute >= 1024L * 1024L * 1024L -> (1024.0 * 1024.0 * 1024.0) to SizeUnit.GB
                absolute >= 1024L * 1024L -> (1024.0 * 1024.0) to SizeUnit.MB
                absolute >= 1024L -> 1024.0 to SizeUnit.KB
                else -> 1.0 to SizeUnit.BYTE
            }
        // ASCII digits and separators always, in both languages (ADR-0054).
        val format = NumberFormat.getNumberInstance(Locale.US)
        format.maximumFractionDigits = if (unit == SizeUnit.BYTE) 0 else 1
        format.minimumFractionDigits = 0
        format.isGroupingUsed = true
        return format.format(absolute / divisor) to unit
    }

    enum class SizeUnit { BYTE, KB, MB, GB }

    @StringRes
    fun sizeUnitLabel(unit: SizeUnit): Int =
        when (unit) {
            SizeUnit.BYTE -> R.string.viewer_size_byte
            SizeUnit.KB -> R.string.viewer_size_kb
            SizeUnit.MB -> R.string.viewer_size_mb
            SizeUnit.GB -> R.string.viewer_size_gb
        }

    fun formatDate(epochMillis: Long, language: ResolvedViewerLanguage): String {
        val locale = locale(language)
        val formatter = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale)
        return formatter.format(Date(epochMillis))
    }
}
