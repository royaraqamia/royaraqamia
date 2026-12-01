/*
 * Copyright (C) 2026 royaraqamia
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package dev.patrickgold.florisboard.ime.text

/**
 * The Arabic tashkeel the keyboard can commit (ADR-0219, ADR-0221).
 *
 * A mark is a combining character: it belongs to the letter before the caret,
 * not to a word of its own. Two consequences are handled where the mark is
 * typed, not here: the end-of-word space logic must not insert a space before
 * it, and the fold that turns digits into ASCII must leave it alone.
 *
 * [TASHKEEL_ROW] is what the number-row toggle shows one tap away; [EXTENDED] is
 * the key's own popup. The two lists together are the full pack the product
 * promises, and `layouts/numericRow/arabic_tashkeel.json` is generated from the
 * first one.
 */
object ArabicMarks {
    /** The three tanweens, fatha, damma, kasra, shadda and sukun. */
    val TASHKEEL_ROW: List<Char> = listOf(
        '\u064E', // fatha
        '\u064F', // damma
        '\u0650', // kasra
        '\u0652', // sukun
        '\u0651', // shadda
        '\u064B', // fathatan
        '\u064C', // dammatan
        '\u064D', // kasratan
    )

    /** Maddah above, hamza above, hamza below, superscript alef, subscript alef and tatweel. */
    val EXTENDED: List<Char> = listOf(
        '\u0653', // maddah above
        '\u0654', // hamza above
        '\u0655', // hamza below
        '\u0670', // superscript alef
        '\u0656', // subscript alef
        '\u0640', // tatweel
    )

    /** Every character the tashkeel door adds, in row-then-popup order. */
    val ALL: List<Char> = TASHKEEL_ROW + EXTENDED

    fun isCombiningMark(text: String): Boolean = text.length == 1 && isCombiningMark(text[0])

    /** True for the Unicode combining marks an Arabic letter can carry. */
    fun isCombiningMark(char: Char): Boolean =
        char.code in 0x0610..0x061A || // small high signs
            char.code in 0x064B..0x065F || // harakat and Quranic marks
            char.code == 0x0670 || // superscript alef
            char.code in 0x06D6..0x06ED || // Quranic annotation marks
            char.code in 0x08D3..0x08FF // extended Arabic marks

    fun isAttachedToPrevious(text: String): Boolean = text.length == 1 && isAttachedToPrevious(text[0])

    /**
     * True when the character must continue the previous word: a combining mark,
     * or the tatweel that lengthens it. Neither may be preceded by a phantom or
     * automatic space.
     */
    fun isAttachedToPrevious(char: Char): Boolean = char.code == 0x0640 || isCombiningMark(char)
}
