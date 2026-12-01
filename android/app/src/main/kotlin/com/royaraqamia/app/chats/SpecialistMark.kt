package com.royaraqamia.app.chats

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * A specialist's deterministic face, the app's half of
 * `frontend/ui/chats/specialist-mark.tsx` (ADR-0232, ADR-0234 decision 5).
 *
 * The catalogue's `markVariant` is 1-12; it selects one of twelve fixed tint
 * pairs, so the same specialist is the same colour on every device without an
 * upload. The glyph is the first letter of the Arabic name — the app's initial
 * avatar, not a second illustration language — and the name is always adjacent,
 * so the mark itself is decorative.
 *
 * The tones are the site's own pairs, in its order. A member's uploaded face
 * wins where one exists; this is the fallback the list draws for a type with
 * none.
 */
private val MARK_TONES: List<Pair<Color, Color>> =
    listOf(
        Color(0xFFF43F5E) to Color(0xFFF97316),
        Color(0xFFF59E0B) to Color(0xFF84CC16),
        Color(0xFF10B981) to Color(0xFF14B8A6),
        Color(0xFF06B6D4) to Color(0xFF0EA5E9),
        Color(0xFF3B82F6) to Color(0xFF6366F1),
        Color(0xFF8B5CF6) to Color(0xFFA855F7),
        Color(0xFFD946EF) to Color(0xFFEC4899),
        Color(0xFFEC4899) to Color(0xFFF43F5E),
        Color(0xFF64748B) to Color(0xFF52525B),
        Color(0xFF14B8A6) to Color(0xFF059669),
        Color(0xFFF97316) to Color(0xFFD97706),
        Color(0xFF6366F1) to Color(0xFF2563EB),
    )

@Composable
fun SpecialistMark(
    /** The catalogue's 1-12 mark; out-of-range falls back to the first tint. */
    variant: Int,
    /** The Arabic name the glyph is taken from; never rendered as text. */
    name: String,
    size: Dp = 36.dp,
) {
    val (from, to) = MARK_TONES[(variant.coerceIn(1, 12)) - 1]
    val glyph = name.trim().firstOrNull()?.toString().orEmpty()

    Box(
        modifier =
            Modifier.size(size)
                .background(Brush.linearGradient(listOf(from, to)), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = glyph,
            color = Color.White,
            fontSize = (size.value * 0.39f).sp,
            fontWeight = FontWeight.Bold,
        )
    }
}
