package com.royaraqamia.app.text

/**
 * Arabic counted-noun agreement, in one place (#2331).
 *
 * A numeral picks the noun's form: 1 singular, 2 dual, 3-10 plural (`few`),
 * 11-99 singular accusative (`many`), and 0 / the round hundreds the plain
 * singular (`other`). The words stay in the generated copy objects; this module
 * only says which of the five a count takes, the same rule the web side reads
 * from `shared/text/arabic-count.ts`.
 *
 * The 3-10 and 11-99 rules read `count % 100`, so 286 ends in 86 and takes the
 * accusative - «286 آيةً». The dual is exact: 102 is `other`, because the noun
 * follows the numeral rather than the remainder.
 */
enum class ArabicCountForm { One, Two, Few, Many, Other }

/** The five forms of one counted noun, as the copy source declares them. */
data class ArabicCountForms(
    val one: String,
    val two: String,
    val few: String,
    val many: String,
    val other: String,
)

fun arabicCountForm(count: Int): ArabicCountForm =
    when {
        count == 1 -> ArabicCountForm.One
        count == 2 -> ArabicCountForm.Two
        count % 100 in 3..10 -> ArabicCountForm.Few
        count % 100 in 11..99 -> ArabicCountForm.Many
        else -> ArabicCountForm.Other
    }

/**
 * The noun with its numeral taken out, so a caller can draw the figure in the
 * digits font: `286` answers before "", numeral "286", after " آيةً"; `2`
 * answers «آيتان» and no numeral at all, because Arabic counts the dual in
 * words.
 */
data class ArabicCountText(val before: String, val numeral: String?, val after: String)

fun arabicCountText(count: Int, forms: ArabicCountForms): ArabicCountText {
    val text = formOf(count, forms)
    val at = text.indexOf(COUNT)
    if (at < 0) return ArabicCountText(before = text, numeral = null, after = "")
    return ArabicCountText(
        before = text.substring(0, at),
        numeral = grouped(count),
        after = text.substring(at + COUNT.length),
    )
}

/** The noun with its numeral substituted, for a sentence that lays out its own text. */
fun arabicCount(count: Int, forms: ArabicCountForms): String {
    val parts = arabicCountText(count, forms)
    return parts.before + (parts.numeral ?: "") + parts.after
}

private fun formOf(count: Int, forms: ArabicCountForms): String =
    when (arabicCountForm(count)) {
        ArabicCountForm.One -> forms.one
        ArabicCountForm.Two -> forms.two
        ArabicCountForm.Few -> forms.few
        ArabicCountForm.Many -> forms.many
        ArabicCountForm.Other -> forms.other
    }

/** `1234` -> `1,234`: the separator `toLocaleString('en-US')` writes on the web. */
private fun grouped(count: Int): String =
    count.toString().reversed().chunked(3).joinToString(",").reversed()

private const val COUNT = "{count}"
