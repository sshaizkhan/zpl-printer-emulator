# Benchmark of the MCP server

Does an agent correct or write a label faster and with fewer tokens when it has the MCP server? The same model gets the same tasks twice: as **baseline**, without the server and without a word about the emulator, and as **mcp**, with the server connected.

**The target is missed.** It is half of the tokens and half of the price of the baseline, for jobs of several labels. In the last trial, the thirteenth, with jobs of 11 to 14 labels, the agent with the server needed 64% more tokens, 30% less at the prices of the API and 40% less time. It solved 17 of 18 runs, in place of 6. None of the six jobs met both halves of the target. In the twelfth trial, it needed 94% more tokens and 50% less at these prices. The server was changed after the thirteenth trial, and this is not measured yet.

In the seventh trial, with one label for each run, the agent with the server needed 10% fewer tokens and 36% less at the prices of the API. When the agent only corrects labels, the last trial of that, the fifth, needed more tokens with the server.

**Half of the tokens is out of reach for small jobs.** The tools of Claude Code, the prompt and the description are in both requests of a run. So a run with only one call of the tool still needs about 13,000 tokens, and the baseline needs 18,000 to 25,000 for a small job.

The comparison uses up a part of a Claude subscription, so a person starts it.

## Trials

2027-01-01, `claude-opus-5-6` with effort medium, Claude Code 2.1.358, emulator 6.17.3, at most 300 seconds per run.

**Thirteenth trial**, with the six jobs of [`trial-13-tasks.json`](trial-13-tasks.json), each for 11 to 14 labels, and three runs for each job and side, with the server of commit 96c0bf1 and at most 900 seconds per run. An agent that was told nothing about the server wrote the jobs, and nobody who worked on the server saw them before the trial. 2027-01-02, emulator 6.18.0:

| Job | Labels | Solved, baseline / mcp | Seconds, baseline / mcp | Tokens, baseline / mcp | Price, baseline / mcp | Target |
|---|---|---|---|---|---|---|
| `water-laboratory` | 14 | 1 / 3 | 85.3 / 39.4 | 32,875 / 48,555 | $0.305 / $0.178 | missed |
| `candle-maker` | 12 | 0 / 3 | 98.0 / 53.2 | 35,616 / 54,620 | $0.345 / $0.214 | missed |
| `egg-packing-station` | 11 | 0 / 3 | 122.3 / 95.9 | 42,072 / 87,977 | $0.425 / $0.370 | missed |
| `party-caterer` | 13 | 2 / 2 | 115.6 / 50.2 | 42,640 / 66,118 | $0.438 / $0.262 | missed |
| `car-workshop` | 11 | 1 / 3 | 135.9 / 89.4 | 48,560 / 73,523 | $0.510 / $0.375 | missed |
| `auction-house` | 13 | 2 / 3 | 72.8 / 50.3 | 29,618 / 48,568 | $0.272 / $0.208 | missed |
| Total | 74 | 6 / 17 | 629.8 / 378.5 | 231,381 / 379,361 | $2.295 / $1.607 | 0 of 6 |

Seconds, tokens and price are medians, and the total is their sum.

- **The target is missed on both,** and the price is worse than in the twelfth trial: 30% less in place of 50%.
- **The agent changed nearly all labels by hand after the first call.** In 16 of 18 runs, it read the ZPL and edited it, although the tool had said that nothing was left to do. Each of these rounds costs about 30,000 tokens. After the first call alone, 13 of 18 runs were already solved.
- **The layout could not say how large something has to be.** The jobs ask for a price of 20 mm, a code of 2 cm, or a text as large as it fits. The tool chose its own sizes, so the agent had to look and to correct them.
- **The server had a fault.** A black bar that is higher than wide was printed too wide, over the text beside it. The tool did not notice it.
- **One run with the server is unsolved,** in `party-caterer`. It was the only one that the agent left as the tool wrote it, with a `#` that was printed. The 12 unsolved runs of the baseline mostly printed a QR code too low, because an earlier `^BY` has a height.
- **All 444 prints were also judged by eye.** The baseline had 15 labels with a serious fault and 56 with a small one, the server 1 and 37. The judge had read some of the calls before, so this was not blind.

After this trial, a layout can have sizes in mm, texts as large as they fit, black areas of a size, and lists with small squares, and the black bar is corrected. The first layout of one run of each job, sent again without a change, now gives right labels in one call, also those that failed before. That is no proof, because the layout was changed for these jobs.

**Twelfth trial**, with the six jobs of [`trial-12-tasks.json`](trial-12-tasks.json), each for 11 to 14 labels, and three runs for each job and side, with the server of commit 7cb7cef and at most 900 seconds per run. An agent that was told nothing about the server wrote the jobs, and nobody who worked on the server saw them before the trial. 2027-01-02, emulator 6.18.0:

| Job | Labels | Solved, baseline / mcp | Seconds, baseline / mcp | Tokens, baseline / mcp | Price, baseline / mcp | Target |
|---|---|---|---|---|---|---|
| `ironmongery-bins` | 12 | 1 / 3 | 68.0 / 13.6 | 27,977 / 15,474 | $0.243 / $0.047 | missed, tokens |
| `power-supplies` | 12 | 2 / 3 | 62.8 / 23.4 | 27,223 / 17,169 | $0.235 / $0.070 | missed, tokens |
| `air-cargo` | 11 | 1 / 3 | 119.5 / 158.3 | 42,654 / 270,142 | $0.427 / $0.529 | missed |
| `public-library` | 13 | 1 / 3 | 102.0 / 12.8 | 35,986 / 16,593 | $0.344 / $0.044 | met |
| `bakery-counter` | 13 | 3 / 3 | 106.5 / 42.9 | 39,466 / 53,729 | $0.384 / $0.204 | missed |
| `paint-factory` | 14 | 3 / 1 | 115.9 / 36.8 | 41,380 / 42,483 | $0.427 / $0.141 | missed |
| Total | 75 | 11 / 16 | 574.7 / 287.8 | 214,686 / 415,590 | $2.060 / $1.035 | 1 of 6 |

Seconds, tokens and price are medians, and the total is their sum.

- **The target is missed on both.** The tokens are 94% more, and the price is 49.8% less. The time is half.
- **One job made most of the tokens, because our check was wrong.** The last label of `air-cargo` is printed sideways, which a layout could not do. So the agent wrote its ZPL, and the check said again and again that a text does not fit, although it did. These runs had 12 to 20 calls. Without this job, the server needed 15% fewer tokens and 69% less at the prices of the API, which is still not half of the tokens.
- **The grader uses the same check, so the runs were graded again after it was corrected.** First, 9 runs of the baseline and 14 with the server counted as solved. Two runs of the baseline and two with the server were only unsolved because of that fault. The table has the corrected counts. The tokens, the price and the time are as they were measured, with the fault.
- **One call was enough in 8 of 18 runs,** with 15,000 to 18,500 tokens. In the others, the agent read the ZPL and changed it, mostly for a good reason: the layout left out empty rows of a table, and printed the lines of a title in two sizes.
- **Two runs with the server are unsolved,** both of `paint-factory`, because the `#` of `# [ ] Pass` was printed. The baseline mostly failed with texts over a QR code or over a line.
- **All 450 prints were also judged by eye.** The baseline had 16 labels with a serious fault and 18 with a small one, the server 2 and 45. The 2 were cards without their empty table, and their runs counted as solved, because the grader does not notice a missing table. Of the 45, 32 were EAN-13 barcodes that were small or had tiny digits. The judge did not know the side, but could often guess it.

After this trial, both faults of the check are corrected, a layout can have sideways labels, and empty rows, titles of two lines and boxes to tick are printed as they were meant. No trial has measured that yet.

**Eleventh trial**, with the six jobs of [`trial-11-tasks.json`](trial-11-tasks.json), three of 4 to 6 labels and three of 11 to 13, and three runs for each job and side, with the server of commit 35ed51d and at most 900 seconds per run. An agent that was told nothing about the server wrote the jobs, and nobody who worked on the server saw them before the trial. Emulator 6.18.0:

| Job | Labels | Solved, baseline / mcp | Seconds, baseline / mcp | Tokens, baseline / mcp | Price, baseline / mcp | Target |
|---|---|---|---|---|---|---|
| `plant-pots` | 6 | 0 / 0 | 37.3 / 9.1 | 18,284 / 13,220 | $0.127 / $0.033 | missed, not solved |
| `fire-extinguishers` | 4 | 3 / 3 | 70.7 / 10.3 | 25,407 / 14,041 | $0.226 / $0.032 | missed, tokens |
| `dry-cleaning` | 5 | 3 / 3 | 70.4 / 8.9 | 24,860 / 13,405 | $0.221 / $0.028 | missed, tokens |
| `marathon-bags` | 12 | 3 / 3 | 66.5 / 41.3 | 27,686 / 52,748 | $0.259 / $0.184 | missed |
| `feed-mill` | 13 | 3 / 3 | 122.6 / 64.3 | 44,977 / 66,052 | $0.443 / $0.264 | missed |
| `campsite` | 11 | 2 / 3 | 112.6 / 60.6 | 40,112 / 53,910 | $0.391 / $0.216 | missed |
| Total | 51 | 14 / 15 | 480.1 / 194.6 | 181,326 / 213,376 | $1.668 / $0.758 | 0 of 6 |

Seconds, tokens and price are medians, and the total is their sum.

- **The price and the time are less than half, the tokens are not.** The server side wrote 60,684 tokens in all runs, the baseline 170,836. These cost the most. Most other tokens are read from the cache, which is cheap, but each call reads all of them again.
- **The small jobs cannot reach half of the tokens.** With one call, `fire-extinguishers` and `dry-cleaning` needed 53 to 55% of the baseline. About 11,500 tokens of these runs were the cached part of both requests.
- **All nine runs of the large jobs had more than one call,** mostly `Read` and then edits of the ZPL, although the tool had said that nothing was left to do. In `campsite`, marks such as `[ ]` for a box to tick, `!` in a table and the `>` of `>55` were printed as text. In `marathon-bags`, labels without a note had an empty box. In `feed-mill`, the largest texts were too small, and a bar did not touch its frame. One run of `marathon-bags` wrote the ZPL without the tool.
- **`plant-pots` is unsolved because of its check.** It looks for "Pot" and "9 cm" as two texts, and the description asks for both on one line. All six runs printed "Pot 9 cm". The counts are left as they are. Without this job, the baseline solved 14 of 15 and the server 15 of 15, and the tokens are 23% more and the price 53% less.
- **One run of the baseline was graded again.** The check wrongly refused a text at `^FT` in a run of `fire-extinguishers`, which was found after the twelfth trial. Before, it counted as unsolved, and the total was 13.
- **All 306 prints were also judged by eye.** The baseline had 7 labels with a serious fault and 49 with a small one, the server 0 and 54. The judge did not know the side, but could often guess it from the style.

After this trial, the layout got boxes to tick and black cells, and understands these marks. Boxes without a value are left out, titles use the free room, and centred texts are exactly in the middle. Layouts of the first calls of all six jobs, sent again, now give right labels in one call, apart from the check of `plant-pots`. That is no proof, because the layout was changed for these jobs.

**Tenth trial**, with the six jobs of [`trial-10-tasks.json`](trial-10-tasks.json), three of 5 or 6 labels and three of 11 to 13, and three runs for each job and side, with the server of commit 392811b and at most 900 seconds per run. An agent that was told nothing about the server wrote the jobs, and nobody who worked on the server saw them before the trial. Emulator 6.18.0:

| Job | Labels | Solved, baseline / mcp | Seconds, baseline / mcp | Tokens, baseline / mcp | Price, baseline / mcp | Target |
|---|---|---|---|---|---|---|
| `hearing-aids` | 6 | 3 / 3 | 108.7 / 81.3 | 33,484 / 115,990 | $0.325 / $0.318 | missed |
| `house-move` | 5 | 0 / 3 | 144.5 / 102.3 | 45,387 / 102,349 | $0.463 / $0.469 | missed |
| `shoe-boxes` | 6 | 3 / 3 | 68.0 / 69.9 | 27,360 / 54,672 | $0.252 / $0.290 | missed |
| `tour-cases` | 12 | 0 / 3 | 83.8 / 62.4 | 33,335 / 102,587 | $0.319 / $0.334 | missed |
| `recycling-yard` | 11 | 1 / 3 | 128.6 / 21.9 | 45,395 / 21,012 | $0.446 / $0.082 | met |
| `cable-drums` | 13 | 1 / 3 | 177.9 / 33.1 | 63,639 / 23,766 | $0.718 / $0.136 | met |
| Total | 53 | 8 / 18 | 711.4 / 370.9 | 248,600 / 420,376 | $2.523 / $1.628 | 2 of 6 |

Seconds, tokens and price are medians, and the total is their sum.

- **One call is half of the tokens, more calls are not.** The five runs with one call needed 20,101 to 23,766 tokens. Of the other 13 runs with the server, 12 used `fix_label` too, and 10 of these needed more than 70,000 tokens.
- **Labels that do fit were refused.** In `house-move`, `hearing-aids` and `shoe-boxes`, the tool found too little room for a full label, or for any QR code on a small label at 600 dpi. The answer did not say how much was missing. So the agent sent the layout again in parts, up to ten times, and then wrote these labels by hand.
- **The agent did not like the sizes.** In all runs of `tour-cases`, the first layout was right for the check. But the bar at the top did not go to the edges, and the texts were small although there was room. So the agent read the file and changed about 20 places on each of 12 labels.
- **All ten unsolved runs of the baseline** had a barcode that was cut off or had something printed over it, or texts that were printed over something.
- **All 318 prints were also judged by eye.** With the server, no label had a serious fault, and 90 of 159 had a small one. Without it, 51 had a serious fault and 23 a small one. The judge had seen before which runs were not solved, and could often guess the side from the style.

After this trial, full labels get smaller gaps, the labels of a table have the same places, and titles, boxes, bars and barcodes use the free room. The layouts of the first calls of five of these jobs, sent again, now give right labels in one call. That is no proof, because the layout was changed for these jobs.

**Ninth trial**, with the six jobs of [`trial-9-tasks.json`](trial-9-tasks.json), three of 4 or 5 labels and three of 11 to 13, and three runs for each job and side, with the server of commit b742930 and at most 900 seconds per run. An agent that was told nothing about the server wrote the jobs, and nobody who worked on the server saw them before the trial. Emulator 6.18.0:

| Job | Labels | Solved, baseline / mcp | Seconds, baseline / mcp | Tokens, baseline / mcp | Price, baseline / mcp | Target |
|---|---|---|---|---|---|---|
| `guitar-strings` | 5 | 3 / 3 | 51.9 / 13.6 | 23,894 / 14,452 | $0.196 / $0.041 | missed, tokens |
| `pool-service` | 5 | 1 / 2 | 82.3 / 25.6 | 30,938 / 40,330 | $0.284 / $0.120 | missed |
| `exam-office` | 4 | 3 / 3 | 63.3 / 46.7 | 26,046 / 44,393 | $0.209 / $0.191 | missed |
| `fishing-lures` | 12 | 3 / 3 | 66.9 / 17.3 | 28,971 / 15,542 | $0.256 / $0.045 | missed, tokens |
| `solar-park` | 11 | 2 / 3 | 158.5 / 92.4 | 55,197 / 112,371 | $0.575 / $0.371 | missed |
| `cheese-dairy` | 13 | 3 / 1 | 114.6 / 32.2 | 45,592 / 23,771 | $0.445 / $0.116 | missed, solved less often |
| Total | 50 | 15 / 15 | 537.5 / 227.8 | 210,638 / 250,859 | $1.965 / $0.883 | 0 of 6 |

Seconds, tokens and price are medians, and the total is their sum. For the target, an unsolved run with the server counts as the most expensive one. So `pool-service` misses the price too, with $0.283.

- **The number of calls decides about the tokens.** In the three jobs with one call, the server side needed 52 to 60% of the tokens of the baseline. In the others, it needed 130 to 204%, with up to seven calls.
- **All 8 runs with more than one call ended with `Read` and edits of the ZPL.** The layout had nothing for a line to write on. So the agent wrote `Name ____`, which was printed with its underscores, or put free space and a line into columns. Then it corrected these places by hand, and changed small things at the same time, mostly sizes.
- **In 3 runs, free space took so much room that a label was refused**, and the agent sent the layout again.
- **Three runs with the server were not solved.** In one, `# ! POOL CLOSED` was printed with its `!`, in place of a black bar. In two, "From" and the address beside it are one text in place of two.
- **Three runs of the baseline were not solved**, all because of a QR code that was cut off or had texts over it.
- **All 300 prints were also judged by eye.** The baseline had 4 labels with a serious fault, and the server 1. But the server had small ones on 117 of 150 labels, and the baseline on 13: small barcodes, uneven gaps, and texts that were not in the middle of a bar. The judge did not know the side, but could often guess it from the style.

After this trial, the layout got lines to write on, small texts and a table for each design. Free space gives way if there is no room, and the gaps and barcodes were corrected. The layouts of the first calls of the trial, sent again, now give right labels in one call. That is no proof, because the layout was changed for these jobs.

**Eighth trial**, with the six jobs of [`trial-8-tasks.json`](trial-8-tasks.json), each for four to six labels in one file, and three runs for each job and side, with the server of commit 6321465. An agent that was told nothing about the server wrote the jobs, and nobody who worked on the server saw them before the trial. The target was half of the tokens and price:

| Job | Solved, baseline / mcp | Seconds, baseline / mcp | Tokens, baseline / mcp | Price, baseline / mcp | Target |
|---|---|---|---|---|---|
| `honey-jars` | 3 / 3 | 41.4 / 28.9 | 20,375 / 46,303 | $0.148 / $0.137 | missed |
| `dental-implants` | 3 / 3 | 38.2 / 31.3 | 19,534 / 58,864 | $0.142 / $0.159 | missed |
| `brewery-kegs` | 3 / 3 | 59.9 / 46.8 | 26,028 / 44,898 | $0.230 / $0.186 | missed |
| `vet-patient` | 1 / 3 | 79.5 / 62.2 | 30,487 / 78,739 | $0.270 / $0.291 | missed |
| `lift-plates` | 0 / 3 | 90.0 / 80.7 | 33,158 / 108,000 | $0.302 / $0.337 | missed |
| `film-rental` | 2 / 3 | 127.0 / 91.5 | 44,814 / 37,770 | $0.461 / $0.314 | missed |
| Total | 12 / 18 | 436.0 / 341.4 | 174,396 / 374,574 | $1.553 / $1.424 | 0 of 6 |

Seconds, tokens and price are medians, and the total is their sum. The price is what Claude Code estimates for the API.

- **The layout itself is short.** For `dental-implants`, the agent wrote about 620 characters in the first call, and 3,800 without the server.
- **Then the agent looked at the label.** It asked for the image in 16 of 18 runs, and changed the ZPL by hand in most of them, with up to 76 edits. Each of these calls is a request with everything before it again, most of it from the cache.
- **The layout lacked what the jobs asked for**, such as a frame, a black bar with white text and free space for a signature. In 4 runs, the agent wrote the ZPL itself.
- **All six unsolved runs of the baseline had a QR code** that was cut off or had a text over it.
- **All prints were also judged by eye**, by one judge who knew some of the ZPL already. None with the server had a serious fault, but it had more small ones in spacing and use of room.
- When the trial ended, the report counted `vet-patient` and `lift-plates` as met, because most runs of the baseline were not solved. Now such a run counts with the tokens and the price that it has used.

After this trial, the layout got frames, boxes, black bars and free space, and the tool tells that nothing is left to do. By default, `fix_label` has no parameter for the image any more. Written by hand, one layout for each job now solves all six. That is no proof, because the layout was changed for these jobs.

**Seventh trial**, in which the agent writes the label again, with the ten descriptions of [`trial-7-tasks.json`](trial-7-tasks.json), three runs for each task and side, and the server of commit ee02806. An agent that was told nothing about the server wrote them, and nobody who worked on the server saw them before the trial. All 60 runs were solved:

| Task | Seconds, baseline / mcp | Tokens, baseline / mcp | Target |
|---|---|---|---|
| `jeweller-ring-tag` | 14.2 / 9.9 | 11,261 / 11,197 | met |
| `theatre-costume-tag` | 16.8 / 10.3 | 12,260 / 11,463 | met |
| `optician-job-ticket` | 23.4 / 18.0 | 14,555 / 13,802 | met |
| `tyre-rack-sticker` | 16.2 / 11.5 | 12,511 / 12,175 | met |
| `museum-loan-crate` | 33.1 / 20.9 | 16,793 / 14,894 | met |
| `fabric-roll-label` | 29.1 / 17.3 | 15,426 / 13,645 | met |
| `hand-cream-back-label` | 29.1 / 14.1 | 15,843 / 13,033 | met |
| `bicycle-repair-ticket` | 29.2 / 19.6 | 15,920 / 14,554 | met |
| `steel-plate-heat-tag` | 44.5 / 26.5 | 19,451 / 15,979 | met |
| `laminate-flooring-pack` | 28.0 / 16.9 | 15,013 / 13,206 | met |
| Total | 263.6 / 165.0 | 149,033 / 133,948 | 10 of 10 |

Seconds and tokens are medians, and the total is their sum.

- **One call was enough in every run**, and the agent never asked for the image. So both sides needed 60 requests. In the sixth trial, the server needed 86.
- **The tool corrected nothing.** All 30 labels were right as the agent had sent them, so the saving does not come from corrections.
- **The agent wrote 40% less**, 52,564 tokens of output in place of 88,007. The likely reason is that the description of the tool says not to calculate sizes. No trial has tested if the same sentence in the prompt, without the server, saves as much.
- **For three tasks, the difference in tokens is small**: for `jeweller-ring-tag`, `theatre-costume-tag` and `tyre-rack-sticker`, the lowest run without the server is below the highest with it.
- For all runs, Claude Code estimates $1.70 at the prices of the API, and $2.67 without the server.
- **All prints were also judged by eye**, before it was known which side had written them. None looked wrong. In one with the server, a text almost touches its box.
- The author of the descriptions got two tasks of the sixth trial as an example of the format, and the names of all older tasks, to choose other ones.

**Sixth trial**, in which the agent writes the label, with the ten descriptions of [`trial-6-tasks.json`](trial-6-tasks.json) and three runs for each task and side. An agent that knew nothing about the server wrote them, and nobody who worked on the server saw them before the trial:

| Task | Solved, baseline / mcp | Seconds, baseline / mcp | Tokens, baseline / mcp | Target |
|---|---|---|---|---|
| `tea-towel-price-tag` | 3 / 3 | 13.7 / 15.6 | 11,393 / 18,423 | missed |
| `library-asset-tag` | 3 / 3 | 12.6 / 9.1 | 11,222 / 11,350 | missed, not fewer tokens |
| `warehouse-pick-location` | 0 / 3 | 12.8 / 19.9 | 11,071 / 26,016 | met, only solved with the server |
| `bakery-tray-label` | 3 / 3 | 16.1 / 11.9 | 12,352 / 12,319 | met |
| `lab-serum-tube-rack` | 3 / 3 | 21.2 / 16.1 | 13,059 / 19,556 | missed, not fewer tokens |
| `coffee-carton-label` | 3 / 3 | 20.6 / 14.7 | 13,401 / 13,178 | met |
| `capacitor-reel-label` | 1 / 3 | 23.2 / 22.5 | 14,124 / 22,220 | met, mostly not solved without the server |
| `seafood-pallet-label` | 3 / 3 | 36.0 / 30.5 | 18,062 / 28,612 | missed, not fewer tokens |
| `frozen-lasagne-back-label` | 3 / 3 | 47.5 / 31.8 | 20,205 / 28,201 | missed, not fewer tokens |
| `solvent-drum-hazard-label` | 3 / 3 | 49.7 / 31.7 | 21,561 / 30,790 | missed, not fewer tokens |
| Total | 25 / 30 | 253.4 / 203.8 | 146,450 / 210,665 | 4 of 10 |

Seconds and tokens are medians, and the total is their sum.

- **Without the server, two labels failed in 5 of 6 runs.** A large text was too wide for its block, so a printer divides it and prints the rest over it. And a QR code was printed over a line and two texts, because `^BY` moves it down. Labelary prints both in the same wrong way.
- **With the server, the agent wrote 27% less**, 61,044 tokens of output in place of 84,112. Most of its other tokens were read from the cache. For all runs, Claude Code estimates $2.26 at the prices of the API, and $2.55 without the server.
- **The image cost the most.** The agent asked for it in 28 of 30 runs, and 47 times in all.
- **A second call costs about as much as all of the baseline**, because each request has everything before it again. Where one call was enough, both sides needed about the same.
- **All prints were also judged by eye**, before it was known which side had written them. None of those with the server looked wrong. Two of the baseline counted as solved although the bars run into the digits below them.
- **Graded again with a later version**, two more runs of the baseline are not solved, both for `tea-towel-price-tag`, because a text is printed over a line or box. So 23 of its 30 runs are right. The table has the first result.
- **All failures are in two of ten tasks**, so with other labels, the difference can be smaller. The server and the grader use the same checks.
- **The image also caused most second calls.** In 11 of the 17 runs with more than one call, the first label was right already, and the agent changed its look after it had seen it. In the other 6, it had made the same two mistakes as the baseline.

After this trial, the image became smaller, with at most 250,000 dots, and the description tells the agent that it is only for the user. The tool now corrects both of these mistakes by itself. In the seventh trial, the agent no longer asked for the image. The corrections are not measured, because its labels had no mistakes.

**Fifth trial**, with the ten tasks of [`trial-5-tasks.json`](trial-5-tasks.json), again new labels by an agent that knew nothing about the server, and three runs for each task and side. All 60 runs were solved:

| Task | Seconds, baseline / mcp | Tokens, baseline / mcp | Target |
|---|---|---|---|
| `cell-bank-vial-box` | 8.3 / 7.2 | 15,560 / 21,981 | missed |
| `paint-roller-outer-carton` | 11.0 / 9.7 | 15,723 / 19,020 | missed |
| `mill-pallet-logistics` | 9.9 / 8.3 | 15,596 / 21,659 | missed |
| `ceramics-handling-tag` | 11.0 / 10.7 | 19,070 / 25,591 | missed |
| `deli-noodle-tray` | 7.9 / 7.2 | 15,606 / 20,950 | missed |
| `server-room-asset` | 11.4 / 6.5 | 15,635 / 19,866 | missed |
| `spare-parts-parcel` | 9.6 / 13.0 | 15,599 / 22,863 | missed, also slower |
| `bulk-bin-sign` | 9.1 / 6.3 | 9,563 / 11,328 | missed |
| `garden-centre-rack` | 11.3 / 6.6 | 10,073 / 12,190 | missed |
| `pharmacy-tote-slip` | 10.5 / 7.6 | 9,992 / 12,433 | missed |
| Total | 100.1 / 83.2 | 142,417 / 187,881 | 0 of 10 |

Seconds and tokens are medians, and the total is their sum.

- **The tool corrected one of the seven mistakes by itself**, the missing `^CI28`. The agent corrected the others, and for that it needed as many requests as without the server, 81 on both sides. Each was larger.
- **Three mistakes are unknown to the check**: a second check digit, a GS1 barcode without its mode, and an image with the wrong row length. The agent found them because the tool now returns the label.
- **In 18 of 30 runs, the agent also read the file**, which the tool had returned already.
- **For a right label, more than 1,000 tokens are not explained** by the definition of the tool, the label and the thinking. The agent may have asked for the image, which the benchmark did not record then.

After this trial, the description told the agent to use the tool instead of reading the file, and the benchmark recorded what the agent passes to each tool.

**Fourth trial**, with the ten tasks of [`new-tasks.json`](new-tasks.json), and three runs for each task and side. The labels were written by an agent that knew nothing about the server, and were not changed after that:

| Task | Solved, baseline / mcp | Seconds, baseline / mcp | Tokens, baseline / mcp | Target |
|---|---|---|---|---|
| `bin-location-tag` | 3 / 3 | 6.5 / 3.7 | 15,055 / 9,402 | met |
| `pump-spare-part` | 3 / 0 | 8.3 / 3.4 | 15,250 / 9,264 | missed, not solved |
| `courier-side-text` | 3 / 3 | 9.9 / 22.3 | 15,681 / 23,851 | missed |
| `carton-order-barcode` | 3 / 3 | 10.4 / 5.2 | 15,850 / 9,442 | met |
| `granola-ingredients` | 3 / 3 | 9.3 / 6.5 | 15,838 / 9,414 | met |
| `return-qr-code` | 3 / 3 | 9.1 / 10.9 | 15,067 / 21,125 | missed |
| `cold-chain-box` | 3 / 0 | 7.7 / 3.5 | 15,317 / 9,275 | missed, not solved |
| `component-reel` | 3 / 3 | 8.7 / 10.0 | 15,313 / 21,391 | missed |
| `pallet-landscape` | 3 / 3 | 10.1 / 3.6 | 9,814 / 9,278 | met |
| `freezer-sample-rack` | 3 / 3 | 8.7 / 3.3 | 9,614 / 9,234 | met |
| Total | 30 / 24 | 88.6 / 72.5 | 142,799 / 131,676 | 5 of 10 |

Seconds and tokens are medians, and the total is their sum. It flatters the server, because its wrong answers were fast.

- **It made the agent miss two mistakes.** The tool said that the label passes all checks, so the agent did not look at it. After this trial, it returned the label, and found both mistakes.
- **Where it could not correct the label, it cost more than it saved**, because the agent then read and changed the file itself. After this trial, it took the edits of the agent, and corrected two of these three.

**Third trial**, the ten tasks of `tasks.json` with one run for each side, so a difference in time can be chance, and with `fix_label` as the only tool. Each label was solved by both sides:

| Task | Seconds, baseline / mcp | Tokens, baseline / mcp | Target |
|---|---|---|---|
| `shipping-broken` | 7.7 / 3.9 | 14,319 / 9,609 | met |
| `wrong-command` | 6.3 / 3.6 | 13,910 / 9,609 | met |
| `missing-format` | 6.5 / 4.0 | 14,082 / 9,667 | met |
| `unreadable-barcode` | 7.8 / 4.2 | 14,230 / 9,646 | met |
| `correct-label` | 7.4 / 3.8 | 9,403 / 9,555 | missed, not fewer tokens |
| `wide-barcode` | 8.8 / 4.4 | 15,306 / 9,640 | met |
| `qr-over-text` | 10.5 / 4.0 | 15,319 / 9,602 | met |
| `text-block` | 10.6 / 4.6 | 15,398 / 9,691 | met |
| `wide-text` | 10.9 / 4.7 | 15,476 / 9,670 | met |
| `correct-full` | 13.0 / 3.9 | 10,327 / 9,559 | met |
| Total | 89.4 / 41.1 | 137,770 / 96,248 | 9 of 10 |

With the server, each run was one call and 2 requests to the model. Without it, the agent needed 3 for a label with a mistake.

- **The tasks were known** when `fix_label` was written, and it corrects all of them by itself. So this tells what an agent saves if the tool can correct the mistake, and not how often it can.
- **The tool and the grader use the same emulator**, so both miss what it does not know.
- **A right label saves little**, because the baseline only reads it and answers.

**Second trial**, the same ten tasks and number of runs, with six tools and without `fix_label`. Each label was solved by both sides:

| Task | Seconds, baseline / mcp | Tokens, baseline / mcp | Target |
|---|---|---|---|
| `shipping-broken` | 8.7 / 11.0 | 14,387 / 36,921 | missed |
| `wrong-command` | 5.2 / 7.2 | 13,845 / 26,127 | missed |
| `missing-format` | 6.0 / 9.2 | 14,073 / 28,231 | missed |
| `unreadable-barcode` | 7.8 / 11.8 | 14,377 / 39,056 | missed |
| `correct-label` | 6.5 / 8.5 | 9,326 / 28,086 | missed |
| `wide-barcode` | 8.8 / 19.1 | 15,553 / 45,354 | missed |
| `qr-over-text` | 10.5 / 18.6 | 15,426 / 45,588 | missed |
| `text-block` | 8.6 / 18.2 | 15,162 / 45,770 | missed |
| `wide-text` | 10.7 / 18.3 | 15,442 / 44,041 | missed |
| `correct-full` | 10.8 / 15.7 | 10,165 / 30,975 | missed |
| Total | 83.6 / 137.6 | 137,756 / 370,149 | 0 of 10 |

**First trial**, only the first five tasks, with the same six tools. Each label was solved by both sides, in 35.9 / 49.7 seconds with 66,150 / 160,054 tokens. The target was missed for all five.

In these two trials, each request had the definitions of six tools, and the agent wrote the whole label again for each of its 2 to 5 calls. The emulator has graded the labels, which is no proof about a real printer.

## Run it

It needs Node.js 20 or later, the server, and [Claude Code](https://code.claude.com/docs/en/setup) on macOS or Linux, signed in with a Claude subscription:

```bash
(cd core && npm ci) && (cd mcp-server && npm ci && npm run build)
```

This tells how many runs there are, and starts nothing:

```bash
node benchmark/run.mjs --runs 5
```

```bash
node benchmark/run.mjs --runs 5 --start --out benchmark-results
```

The folder then has `runs.json`, `report.json` and `report.md`. `--model`, `--effort` and `--limit-seconds` set the rest.

- **No API key is used**, also if one is set. The runs count towards the limits of the plan. If a limit is reached, or the plan would go on at an extra cost, the benchmark stops, without a report.
- **Each run is a session of its own** (`claude -p`) in a new folder outside of the repository, which has only the label.
- **Both sides** have the same model, effort, prompt and time limit, and the tools `Read`, `Edit` and `Write`. There is no shell and no web. Only the MCP server differs, and the agent gets its tools in the first request, without searching for them.
- **Your own settings**, `CLAUDE.md`, skills and other MCP servers are left out. The run stops if the session has other tools than planned.
- **The order** is random, and each round has every task once on both sides.

## Try the report

This grades runs that are recorded already. It calls no model, and needs Node.js 18 or later:

```bash
npm ci --prefix core
```

```bash
node benchmark/report.mjs benchmark/recorded/invented.json --json report.json
```

**The runs in `recorded/invented.json` are invented** to test the report, and the report says so at its top. Do not quote their numbers.

## Tasks

`BENCHMARK_TASKS=new-tasks.json` takes the tasks of the fourth trial, and `trial-5-tasks.json` those of the fifth. Both have the same prompt. `trial-6-tasks.json` and `trial-7-tasks.json` have the descriptions of the sixth and seventh, and `trial-8-tasks.json`, `trial-9-tasks.json`, `trial-10-tasks.json`, `trial-11-tasks.json`, `trial-12-tasks.json` and `trial-13-tasks.json` the jobs of the eighth to thirteenth. Without it, [`tasks.json`](tasks.json) counts. It has one prompt for all tasks, and these labels. All data is invented.

| Task | What is wrong |
|---|---|
| `shipping-broken` | The barcode reaches over the right edge |
| `wrong-command` | `^F0` in place of `^FO` |
| `missing-format` | The label recalls a format under another name than it is stored |
| `unreadable-barcode` | A large text is printed over the barcode |
| `correct-label` | Nothing. It must stay as it is |
| `wide-barcode` | One of two barcodes is 26 dots wider than the label |
| `qr-over-text` | The QR code is larger than its room, and a text is printed over it |
| `text-block` | A text needs one line more than its `^FB` allows |
| `wide-text` | A text is wider than the label |
| `correct-full` | Nothing, but there is little room around its fields |

The first five are easy to see in the ZPL. The last five were added after the first trial, in which both sides solved all of the others, and before any model had seen them. Their mistakes depend on the size of what is printed. The report always has all ten.

The prompt does not tell which label is right, and is the same for both sides. For each task, `label` is what the agent gets, and `solution` is one right answer. `mistake` and `solution` are only for the grader and for people.

A task can have a `description` in place of a label. Then the folder is empty, and the agent gets the description after the prompt and writes the label. `paper` is the size that the grader uses, and `leastFont` the smallest height of a font in dots. The data of a GS1-128 has its identifiers in brackets.

A description can also be about several labels in one file. Then `labels` has the `texts` and `barcodes` of each one, in the order in which they must be printed. With `"target": 0.5` beside `tasks`, the server meets the target if it needs at most half of the tokens and half of the price of the baseline, and less time. The price is what Claude Code estimates for the API.

## Grading

[`grade.mjs`](grade.mjs) grades the file after the run. It does not know the side, and ignores what the agent says. A label is solved if all of this is true:

- The [check](../docs/api.md#check-zpl) finds no errors or warnings, and one label is printed.
- Exactly the expected barcodes are read from the image, with their kind and data.
- It has exactly the expected texts.
- The image is the same as that of the solution. If there is more than one good place for the corrected field, this only counts above the line `freeBelow`, in dots from the top.
- A label that was right has not been changed, except for its line ends.

**A label from a description** can have any layout. It is solved if all of this is true:

- The check finds no errors, and no warnings about what is printed. It also looks for texts that are printed over each other or over lines.
- One label is printed, and exactly the expected barcodes are read from its image.
- It has exactly the expected texts. One text can be in several fields, one after the other, and the data of a barcode can be a text too.
- No font is smaller than `leastFont`.

It does not notice a place or size that differs from the description, or a missing line.

**Limits:** the grader uses the emulator, and so does the server. A mistake that the emulator does not know is missed by both, and the agent with the server can see the same findings as the grader. So a solved task is no proof about a real printer. Below `freeBelow`, an added line or another font size is not noticed.

## Report

It has each run, and for each task and side the solved runs, and the median, lowest and highest value of time and tokens. These include the runs that are not solved.

**The target** for a task is a lower median of time and of tokens than the baseline, with at least as many runs solved. For this comparison only, a run that is not solved counts as slower and larger than all others, on both sides. So a fast wrong answer does not help, and the server must solve more than half of its runs. If the target is missed, the report tells why.

A file with runs has these:

| Key | Meaning |
|---|---|
| `format` | `1` |
| `source` | `measured`, or `invented` for tests |
| `model`, `date`, `emulator` | The exact model, the day, and the version of the emulator |
| `limitSeconds` | The time limit of each run |
| `runs` | All runs in the order in which they ran, which should mix tasks and sides |

Other keys, such as the settings of the model, are copied to the JSON report. Each run has these, and `run.mjs` adds the number of `requests`, the `calls` of tools and their `inputs`, the `modelUsage` and version of Claude Code, and `apiPrice`, which is what Claude Code estimates that the API would cost in dollars:

| Key | Meaning |
|---|---|
| `task`, `side` | The ID of the task, and `baseline` or `mcp` |
| `end` | `answered`, `timeout` or `error`. Only `answered` can be solved |
| `seconds` | From the prompt to the last answer, without the start of Claude Code |
| `tokens` | What Claude Code reports for all requests of the run, with its own instructions, which are the same on both sides. Small requests that Claude Code makes to another model are only in `modelUsage`. `input` is what did not come from the cache, also if it was written to it. `cachedInput` was read from the cache. `output` is the rest. The total is the sum of the three. A request that was stopped by the time limit reports none, so those runs have used more |
| `answer` | The content of `label.zpl` after the run, or `null` if it is gone |

Every task needs the same number of runs on both sides, at least one. Otherwise there is no report, so that no task or failed run is left out.

## Limits without a model

`run.test.mjs` also checks what the server adds to every run, for all labels of [`fixtures/tools.json`](../fixtures/tools.json): the definition of its tool has at most 900 characters, and each result has at most 1000 characters without its image, and takes at most 5 seconds. CI machines are slow, so the time only finds a call that hangs.
