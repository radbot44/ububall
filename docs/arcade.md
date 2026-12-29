# Arcade

**Play against CPU** lets you pick an opponent and a side. **Play locally** starts a two-player game on the same device. **Invite a friend** opens a private two-seat room with a link and QR code. A friend can follow the link or paste it in **Join room**. Guests can do any of these without a collection. In Discord both players must be in the same Activity. Paste the invite into **Join room** there. Opening a preview of a link does not take a seat.

The host chooses the board, rules, clock, komi and who goes first. Changes clear both Ready signals. Both players must be ready to start. After a result, offer a rematch or swap sides by agreement. The host can also change settings for the next game. Review moves before starting again. Series wins follow the players across side swaps. The room lists the last 25 results.

## Go

Saffron goes first. Choose 9×9, 13×13 or 19×19. Select an intersection to place a stone. On touch screens, slide to aim and use the orange button to commit. With a keyboard, focus the board, move with the arrows and press Enter. Hold a stone or select it with the keyboard to inspect its group and liberties. Display settings control faces, atari highlights and mouse confirmation on this device.

- Stones connect horizontally and vertically. Remove neighboring opposing groups with no liberties before checking the new stone's group for suicide. A placement may never recreate an earlier position. This compares colors only. Passes are always legal.
- **First Capture** ends on the first capture. Two passes produce a draw.
- **Go** uses area scoring. Two passes enter scoring. Select whole groups to mark them dead or restore them. A change clears both approvals. Living stones and empty points surrounded by one color count. Mixed and unbounded empty regions without an owner are neutral. Prisoners give no extra points. Amethyst gets the chosen komi (default 7.5).
- Either player can resume a disputed game. All marks clear. If both pass again without a placement, all remaining stones count as alive. Otherwise the next pair of passes opens scoring again.
- The default is untimed. Optional clocks allow 5, 10, 20 or 30 minutes per side with no increment. Scoring stops the clock. Resignation or running out of time loses.

## CPU opponents

All five play Go and First Capture on every board size. Saffron moves first. Pick Amethyst to have the CPU open. A rematch keeps your opponent, including when you swap sides. Choosing a different opponent starts a new series.

| Opponent | Difficulty | Style |
| --- | --- | --- |
| Chump | Easy | Takes a catch but sometimes overlooks a threat. |
| Fella | Easy–Medium | Follows your last move and can be drawn away from a fight. |
| Goon | Medium | Picks fights with weak groups. |
| Brick | Medium | Connects groups and claims open space. |
| Charged | Hard | Reads further ahead to find traps and escapes. |

In Go, if you pass on two successive turns and the CPU stands to win or draw, it will pass too. At scoring you decide which groups are dead. Accept the score or resume play to settle it on the board.

## Implementation

`web/app.js` loads Arcade on first visit to `/arcade`. The [rink camera](rink-stage.md) pans between the persistent rink and the Go table. `web/arcade.js` runs setup, lessons, controls and results. `web/go-board.js` uses the existing miniature renderer. Each game has a fresh random seed. Both peers derive faces from that seed and the placement number, picking for contrast against the side's background. The team tint applies only to the display model. Stones have no mint serial, certificate, ownership or effect on play.

`shared/arcade-go.js` owns the rules, scoring and replay. The sign of a board entry identifies its side and the magnitude is the move number. Each move stores a row-major intersection or −1 for a pass. The server rebuilds the repetition index from that list on first placement after hibernation. `shared/arcade-room.js` manages seats, clocks, offers and the series.

`web/go-cpu-worker.js` loads `shared/arcade-cpu.js` on the CPU's first turn. It ranks captures, threats, shape and space, with separate priorities for First Capture. Brick and Charged use time-limited Monte Carlo tree search. Branches use the same rules and repetition history as real moves. A worker failure falls back to a shorter search on the page. The CPU occupies the second local seat and submits its move through the same room and clock checks as a person.

`server/worker.mjs` routes authenticated requests under `/api/ububall/arcade` to one `ArcadeRoom` per invitation. Player IDs come from the verified session and stay on the server. Mutations require the current game number and room revision. The server saves accepted changes in SQLite. WebSockets send revision notices, and `web/arcade-online.js` reads authoritative snapshots on changes and reconnects. A drop pauses play and the clock. After 60 seconds the connected player may claim a win. Leaving intentionally forfeits an active game. After play begins, a third person cannot take a vacated seat. Rooms expire 24 hours after their last accepted game action or shortly after both players leave.

Local games live in the current page. Reloading the online room URL in the same session restores the seat. The room link is private to the two players once both seats are taken. Online rooms have no public queue, spectator link or computer opponent.

Native clients use a room-specific socket ticket. It expires after 30 seconds for new upgrades. An admitted notification socket respects the original session expiry. Hockey tickets and Arcade tickets cannot be exchanged.
