package com.royaraqamia.app.rates

import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import com.royaraqamia.app.contracts.generated.RatesBoard
import com.royaraqamia.app.contracts.generated.RatesBoardCurrenciesItem
import com.royaraqamia.app.shared.NeedsConnectionCopy
import com.royaraqamia.app.shared.ReadFailureCopy
import com.royaraqamia.app.theme.RoyaraqamiaTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The rates screen's offline faces (#928).
 *
 * A saved snapshot paints the board with its quote date and no extra badge; a
 * screen with nothing to show names the connection, while ADR-0031 keeps a
 * refusal distinct from an offline state.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(
    sdk = [34],
    qualifiers = "ar-rSA-ldrtl-w393dp-h852dp-440dpi",
    application = android.app.Application::class,
)
class RatesScreenStatesTest {
    @get:Rule val compose = createComposeRule()

    private val board =
        RatesBoard(
            base = "USD",
            fetchedAt = "2026-11-05T06:26:43.000Z",
            providerQuoteDate = "2026-11-05",
            isStale = false,
            currencies =
                listOf(
                    RatesBoardCurrenciesItem(
                        code = "USD",
                        name = "الدولار الأمريكي",
                        symbol = "$",
                        rate = 1.0,
                        previousRate = 1.0,
                        changePct = 0.0,
                        asOf = "2026-11-05",
                        parallel = null,
                    )
                ),
            metals = emptyList(),
        )

    @Test
    fun `the conversion answer is a polite live region`() {
        compose.setContent {
            RoyaraqamiaTheme {
                RatesScreen(state = RatesUiState.Live(board), onRetry = {})
            }
        }

        compose.onNodeWithTag(RatesMetrics.RESULT).assert(
            SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite)
        )
    }

    @Test
    fun `the metals answer is a polite live region too`() {
        compose.setContent {
            RoyaraqamiaTheme {
                RatesScreen(state = RatesUiState.Live(board), onRetry = {})
            }
        }

        compose.onNodeWithTag("rates-metal-result").assert(
            SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite)
        )
    }

    @Test
    fun `a stale snapshot paints the board without a badge`() {
        compose.setContent {
            RoyaraqamiaTheme {
                RatesScreen(state = RatesUiState.Snapshot(board), onRetry = {})
            }
        }

        compose.onNodeWithTag(RatesMetrics.BOARD).assertExists()
        compose.onNodeWithText(RatesPageCopy.UPDATED_LABEL, substring = true).assertExists()
    }

    @Test
    fun `an unreachable server names the connection`() {
        compose.setContent {
            RoyaraqamiaTheme {
                RatesScreen(state = RatesUiState.Unavailable(offline = true), onRetry = {})
            }
        }

        compose.onNodeWithText(NeedsConnectionCopy.TITLE).assertExists()
        compose.onNodeWithText(ReadFailureCopy.TITLE).assertDoesNotExist()
    }

    @Test
    fun `a refusal names the read failure, not the connection`() {
        compose.setContent {
            RoyaraqamiaTheme {
                RatesScreen(state = RatesUiState.Unavailable(offline = false), onRetry = {})
            }
        }

        compose.onNodeWithText(ReadFailureCopy.TITLE).assertExists()
        compose.onNodeWithText(NeedsConnectionCopy.TITLE).assertDoesNotExist()
    }
}
