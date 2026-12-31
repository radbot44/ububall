# Arcade

**Play against CPU** lets you pick an opponent and a side. **Play locally** starts a two-player game on the same device. **Invite a friend** opens a private two-seat room with a link and QR code. A friend can follow the link or paste it in **Join room**. Guests can do any of these without a collection. In Discord both players must be in the same Activity. Paste the invite into **Join room** there. Opening a preview of a link does not take a seat.

The host chooses the board, rules, clock, komi and who goes first. Changes clear both Ready signals. Both players must be ready to start. After a result, offer a rematch or swap sides by agreement. The host can also change settings for the next game. Review moves before starting again. Series wins follow the players across side swaps. The room lists the last 25 results.

Select **Go**, **Checkers** or **Chess** above the controls to flip the board, or **…** during a game. A host waiting for a friend can switch immediately. Once both seats are taken, either player can ask to switch. The other player can accept or decline. You keep the same room, seats, colors, clock setting, series score and results. Returning to Go restores its board size, rules and komi. Both players ready up again.

During a game the board fills the screen and the site header steps aside, as it does for a match. Only the two players stay beside it, with whose turn it is lit. Each card has the name, the captured pieces (a count in Go) and the clock. **Pass**, a move waiting to be confirmed, a promotion or **Claim win** appears only when it applies, and a line of help only for what the board can't show, such as check or a jump you have to take. **Undo**, **How to play**, **Display settings**, switching games, **Resign** and the way out are behind **…**. Screens with height to spare beside the board also list the moves. Elsewhere, **Review moves** has them after the game. The result names the winner.

Pinch the board to zoom in, up to 3× in Go and 2× in Chess and Checkers. A trackpad pinch or Ctrl and the wheel does the same. Zoomed in, drag with one finger or two to move around; starting on a piece you can move drags the piece instead. A move made out of sight slides into view, and a new game or a result zooms back out.

**Undo** takes back the last turn on one device, or your last turn and the reply against a CPU. A chain of jumps is one turn. It isn't offered in rooms, and time already spent stays spent. Games on one device are saved after every move and come back after a reload, with their series. Their clock stops while the page is closed. Joining a room from its link leaves the saved game alone, and it is there again when you leave.

Playing the CPU takes one tap on an opponent, after picking a side if you want Amethyst. After that, setup offers the same opponent and side as a key of its own, with **Others** beside it. The easier ones answer in about a quarter of a second, once your piece has landed. Go is played on oak, Checkers on painted planks and Chess on inlaid maple and walnut. Each board is one inline picture in `web/arcade.css`, and marked squares tint it. Pieces settle the way their shape would: Go stones rock, Checkers discs chatter flat and Chess pieces teeter on their bases. Each side has its own material: shell and slate in Go, maple and walnut in Checkers, boxwood and ebony in Chess, with Saffron's always the brighter. `landings` in `web/go-board.js` sets the motion and `pieces` in `shared/audio/interface.js` the sound. Their beats match, so change them together. Castling sets the king down before the rook, and a crown lands like a second disc. When a Chess game is won, by mate, resignation or the clock, the losing king sways, falls away from the last move and stays down until you review or play again. At Checkers, a jump that ends the game sends the captured piece spinning off the board. The result waits for either ending, under a second, and a tap or key skips to it. In the phone app a landing piece gives a light buzz and a capture a firmer one. The panel is built once per game and a move changes only its text and classes: don't cut its keys again on a tap.

Switching during play ends the unfinished game without awarding a win. The clock runs while the request is pending. Playing on, declining or disconnecting cancels the request. On one device, confirm before ending an active game. Pick the same CPU again to continue your series.

## Chess

Saffron plays White and moves first. In a private room or against a CPU, your pieces start at the bottom. Local two-player games keep Saffron at the bottom. Pick a piece and tap a marked square, drag between squares or use the arrow keys and Enter. A red ring marks a capture and a red king square means check.

Move the king two squares to castle. Capture en passant by moving onto the square the opposing pawn skipped on its last move. On promotion, choose a queen, rook, bishop or knight. The pawn keeps its face. Move review uses algebraic notation, including check (+) and checkmate (#).

Checkmate wins. Arcade draws automatically on stalemate, insufficient material (bare kings, a single minor piece or only bishops on one color), three occurrences of the same position or 50 moves by each side without a pawn move or capture. The room's usual clock, resignation and disconnect rules apply.

## Checkers

Play American checkers on the dark squares of an 8×8 board. Saffron starts at the bottom and moves up. Amethyst moves down. Select a highlighted ubu and then a marked square, drag between them, or use the arrow keys and Enter.

- Step diagonally forward one square. To capture, jump an opposing piece and land on the empty square just beyond it.
- If any piece can jump, a jump is mandatory. Choose any legal route. Keep jumping with the same piece while it has another jump. Each landing appears in move review.
- Reach the far row to become a king. Crowning ends the turn. Kings step or jump in either direction.
- Capture all opposing pieces or leave the other side without a move to win. The game draws on the third occurrence of a position with the same player to move, or after 40 moves per side with no capture or move by an uncrowned piece. The clock, resignation and reconnect rules also apply.

## Go

Saffron goes first. Choose 9×9, 13×13 or 19×19. Select an intersection to place a stone. On touch screens, slide to aim, then tap the same point again or use the orange button to commit. With a keyboard, focus the board, move with the arrows and press Enter. Hold a stone or select it with the keyboard to inspect its group and liberties. Display settings control faces, atari highlights and mouse confirmation on this device.

- Stones connect horizontally and vertically. Remove neighboring opposing groups with no liberties before checking the new stone's group for suicide. A placement may never recreate an earlier position. This compares colors only. Passes are always legal.
- **First Capture** ends on the first capture. Two passes produce a draw.
- **Go** uses area scoring. Two passes enter scoring. Select whole groups to mark them dead or restore them. A change clears both approvals. Living stones and empty points surrounded by one color count. Mixed and unbounded empty regions without an owner are neutral. Prisoners give no extra points. Amethyst gets the chosen komi (default 7.5).
- In scoring, each side's connected area becomes one slab in its color, running under its own living stones. The number on it is its area: stones plus territory. Areas of three points or fewer and areas with no gap wide enough go without a number. When both accept, the areas are added up one at a time in about a second, the winner's last, with komi and any stones outside a slab joining that side's last one. A tap or key skips to the result. Reduced motion shows it at once. `web/go-territory.js` draws all of this.
- Either player can resume a disputed game. All marks clear. If both pass again without a placement, all remaining stones count as alive. Otherwise the next pair of passes opens scoring again.
- The default is untimed. Optional clocks allow 5, 10, 20 or 30 minutes per side with no increment. Scoring stops the clock. In its last ten seconds a clock turns red and pulses, and yours also ticks. Resignation or running out of time loses.

## CPU opponents

All five play Chess, Checkers, Go and First Capture. Saffron moves first. Pick Amethyst to have the CPU open. A rematch keeps your opponent, including when you swap sides. Choosing a different opponent starts a new series.

| Opponent | Difficulty | Go | Checkers | Chess |
| --- | --- | --- | --- | --- |
| Chump | Easy | Sometimes overlooks a threat. | Takes the jump and often misses the reply. | Grabs loose pieces without looking ahead. |
| Fella | Easy–Medium | Follows your last move. | Favors moves near your last landing. | Chases the piece you just moved. |
| Goon | Medium | Picks fights with weak groups. | Trades pieces and races for crowns. | Seeks checks and trades. |
| Brick | Medium | Connects groups and claims space. | Keeps pieces together and guards the back row. | Shelters the king behind pawns. |
| Charged | Hard | Reads ahead for traps and escapes. | Looks deeper into forced exchanges. | Searches further through captures and checks. |

In Chess, Charged wins most games against Goon and Brick but not all of them, and those two are evenly matched. Both still nearly always beat Fella, and Fella beats Chump.

In Go, if you pass on two successive turns and the CPU stands to win or draw, it will pass too. At scoring you decide which groups are dead. Accept the score or resume play to settle it on the board.

## Implementation

`web/app.js` loads Arcade on first visit to `/arcade`. The [rink camera](rink-stage.md) pans between the persistent rink and the Arcade table. `web/arcade.js` runs setup, lessons, controls and results. `web/arcade-panels.js` fits the game's interlocking keys and player speech bubbles to the space beside or below the board. `web/go-board.js` renders all three games. Both peers derive faces from a fresh game seed and the placement number in Go or the starting piece in Checkers and Chess. The team tint applies only to the display model. Pieces have no mint serial, certificate, ownership or effect on play.

`shared/arcade-go.js` owns the rules, scoring and replay. The sign of a board entry identifies its side and the magnitude is the move number. Each move stores a row-major intersection or −1 for a pass. The server rebuilds the repetition index from that list on first placement after hibernation. `shared/arcade-room.js` manages seats, clocks, offers and the series.

`web/chess-pieces.js` draws each Chess piece once as a shared symbol, built from moulded parts on a foot. Every piece on the board points at it and adds its own face, so change a shape there and it changes everywhere.

`shared/arcade-chess.js` validates moves and reconstructs captures, castling and notation. A replay stores source, destination and an optional promotion. Repetition ignores face identity and counts castling rights and legal en passant targets. `web/chess-pieces.js` fits the generated face to its piece. `web/chess-cpu-worker.js` runs the local search in `shared/chess-cpu.js` with a time budget and iterative deepening.

`shared/arcade-checkers.js` validates each hop, saves the forced landing and keeps a bounded list of reversible positions. A game switch needs a separate offer and acceptance. Changing ordinary settings cannot switch the game. Older room settings without a game kind still mean Go.

`web/checkers-cpu-worker.js` runs `shared/checkers-cpu.js`. It searches complete turns with iterative deepening and alpha-beta pruning. The same piece keeps jumping within a turn. Charged also follows forced captures beyond the normal search depth.

`web/go-cpu-worker.js` loads `shared/arcade-cpu.js` on the CPU's first turn. It ranks captures, threats, shape and space, with separate priorities for First Capture. Brick and Charged use time-limited Monte Carlo tree search. Branches use the same rules and repetition history as real moves. A worker failure falls back to a shorter search on the page. The CPU occupies the second local seat and submits its move through the same room and clock checks as a person.

`server/worker.mjs` routes authenticated requests under `/api/ububall/arcade` to one `ArcadeRoom` per invitation. Player IDs come from the verified session and stay on the server. Mutations require the current game number and room revision. The server saves accepted changes in SQLite. WebSockets send revision notices, and `web/arcade-online.js` reads authoritative snapshots on changes and reconnects. A drop pauses play and the clock. After 60 seconds the connected player may claim a win. Leaving intentionally forfeits an active game. After play begins, a third person cannot take a vacated seat. Rooms expire 24 hours after their last accepted game action or shortly after both players leave.

Local games are saved in the browser. Reloading the online room URL in the same session restores the seat. The room link is private to the two players once both seats are taken. Online rooms have no public queue, spectator link or computer opponent.

Native clients use a room-specific socket ticket. It expires after 30 seconds for new upgrades. An admitted notification socket respects the original session expiry. Hockey tickets and Arcade tickets cannot be exchanged.
