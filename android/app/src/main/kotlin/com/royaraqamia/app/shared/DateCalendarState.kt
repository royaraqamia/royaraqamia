package com.royaraqamia.app.shared

import androidx.compose.runtime.mutableStateOf
import com.royaraqamia.app.contracts.generated.MeResponseDateCalendar

/**
 * The calendar the member reads, as `/api/me` answered it.
 *
 * One process-wide value because every surface draws the same choice: the plan
 * card, the expense list, the news strip and the chat separators all ask
 * [com.royaraqamia.app.plans.PlanDates], which reads this value at the moment it
 * formats. A guest and a brand-new account read [MeResponseDateCalendar.HIJRI],
 * which is what the app drew before the switch existed.
 *
 * The type is the generated enum rather than a hand-written copy of the two
 * strings, so the values cannot drift from the contract the server sends.
 */
object DateCalendarState {
    private var currentState = mutableStateOf(MeResponseDateCalendar.HIJRI)

    /**
     * The value formatters read. It is a Compose state so a surface that shows a
     * date recomposes when the choice changes, not only on the next navigation.
     */
    val current: MeResponseDateCalendar
        get() = currentState.value

    /** Publish the answer from `/api/me`, or the answer to the settings write. */
    fun set(value: MeResponseDateCalendar) {
        currentState.value = value
    }
}
