# Social publishing is a separate programme (#2018)

The roster names ten platforms whose work is publishing to an account. None is
offered as an acting specialist today. Each one needs our own developer app, an
app review by the platform, per-platform content and data-compliance work, and —
for the China platforms — a local entity. Naming that work is this issue's
deliverable; building even one connector is not.

The ten, in the order the programme would take them:

| #   | Platform    | What the connector needs before it could be offered                                                               |
| --- | ----------- | ----------------------------------------------------------------------------------------------------------------- |
| 1   | YouTube     | Our Google Cloud project, Data API scopes and OAuth verification; uploads and comments stay confirmation cards.   |
| 2   | X           | Our developer app, elevated access where the endpoint requires it, and the platform's media rules.                |
| 3   | Instagram   | A Meta app with the Graph API publishing permissions, business verification and a connected professional account. |
| 4   | TikTok      | A TikTok for Developers app, content-publishing scope approval and review of the video itself.                    |
| 5   | Google Ads  | Our developer token, a customer link and review of the write scope; billing changes never leave a card.           |
| 6   | Bilibili    | Our developer app, platform review and a local operating entity for the account connection.                       |
| 7   | Weibo       | Our developer app, interface review and a local operating entity for the account connection.                      |
| 8   | Douyin      | An enterprise developer account, publishing-scope approval and a local operating entity.                          |
| 9   | Xiaohongshu | A professional account, platform-approved publishing access and a local operating entity.                         |
| 10  | WeChat      | An official-account or mini-program app, platform review and a local operating entity for the account connection. |

The order is deliberate. The first five have a public review path we can start
without a local entity; the last five cannot be connected from a foreign entity,
so they wait for that entity rather than shipping an advisory card that looks
like a connector. In every case the specialist stays `advises` until our app is
approved and the member has connected their account; after that, each write is a
tiered confirmation card under ADR-0180, never a silent action.

No code in this note. The catalogue has no social-publishing entry, and
`docs/assistant/roster-not-offered.json` records the reason beside each of the
roster skills that named one of these platforms.
