<!--
INTERNAL DRAFT, NOT POSTED. Before publishing:
1. Demo link is live and verified. Replace [REPO URL] once the repository exists and verify it in a private window.
2. Snowflake section updated with the verified warehouse run and the live explorer, both verified 31 December 2026. Still open: one screenshot of the analytical views in Snowsight.
3. Closed topics stay generic in public copy: the wearables win and the winter image loss are kept for honesty under generic contest labels, with no closed platform named anywhere public.
4. Refresh statuses that changed after 31 December 2026, then regenerate data/events.json, data/events.csv, and the snapshot numbers quoted below.
5. Publish with the official Build Your 2026 Archive template and the required tag: newyearchallenge.
-->

---
title: "My year started in October. 31 entries, 78 days, one phone."
published: false
tags: newyearchallenge, snowflake, webdev, showdev
---

*This is a submission for the DEV New Year Challenge: Build Your 2026 Archive*

## What I Built

**A Year Built From a Phone** is my 2026 archive, losses included. Most
portfolios delete those. I wanted to see what the year looked like with them
left in.

My 2026 did not start in January. For nine months there is nothing to show.
Then, on 14 October, the first public repository appeared: a single HTML
page arguing that evidence should carry more weight than testimony. A second
repository followed four days later. From there it got crowded fast. By
31 December I had recorded 31 entries in 78 calendar days, and my GitHub
account held 39 public repositories. Every bit of it came from an iPhone 15,
because that is the only computer I have. I reviewed code, recorded demos,
filled in forms, and read results on that phone, often late at night. Each
entry in the ledger says what I built, how it ended, and what it taught me.

I did not round the numbers into a nicer story. One entry won, seven lost,
one was abandoned, and twenty-two are still open. The losses earned their
place. They are where I learned that a demo nobody uses proves very little,
and that finishing something small counts for more than announcing something
big.

You can filter the ledger by month, result, or technology, and open any
entry to read its lesson and follow its evidence link. The Patterns page
shows the shape of the sprint: a median gap of one day between entries, a
27 day silence before it started, and ten entries packed into the densest
week. There is also a capsule page. Seal one intention for 2027 in your own
browser, tag it with the lesson it answers, and it stays there until the
date you pick.

## Demo

Live archive: https://a-year-built-from-a-phone.andipangeranm142.workers.dev

Three things to try:

1. Press **Read the losses first**. Seven entries, seven lessons. That is
   the part of the year I learned the most from.
2. Open **Patterns** and check the monthly rhythm. January to September are
   flat zero, then October starts and December carries 22 of the 31 entries.
3. Open **Snowflake**, pick a question, and run it. Six questions, each with
   the real SQL, the result table, and a badge that says whether the answer
   came from the live warehouse or the snapshot fallback.

## Code

Repository: [REPO URL]

The site is static. No build step, no framework. Filtering, aggregation,
export, and capsule validation live in one plain module with Node tests, and
the dataset sits in the repo as JSON and CSV, so you can query the same year
I did.

## How I Built It

I built the dataset from my own project records and public repositories,
and only kept what I could check. The two October entries are my first two
public repositories. Before November, they were the only ones on the
account. Entries with no result yet say awaiting. The quiet months stay
quiet. I was not going to reconstruct them from memory and call it an
archive.

Snowflake does the analysis. On 31 December 2026 I loaded the archive
into a real Snowflake warehouse, database
`YEAR_FROM_A_PHONE`, schema `ARCHIVE`, on an X-Small warehouse with a
resource monitor capping credit use at 10 credits a month. The load taught
me something immediately: my first design put the transform inside
`COPY INTO`, and Snowflake refused it, because `DATE_TRUNC` and `LOWER` are
not supported in a `COPY` transform. The load that shipped is two steps,
`COPY INTO` a raw landing table that keeps the file exactly as received,
then `INSERT ... SELECT` with the transform into `ARCHIVE_EVENTS`. The
validation queries came back clean. 31 entries, 14 October to 30 December,
78 days, 11 submitted, 11 awaiting, 7 lost, 1 won, 1 abandoned, 16 carrying
an evidence link in that load, and a decided win rate of 0.125 that I am
keeping in the post because it is the year I actually had. A later audit
found nine more public evidence links, so the dataset now carries 25 of 31,
with the remaining six labelled as having no public link. I then resynced
the live warehouse table with `MERGE`, and `V_ARCHIVE_SUMMARY` verified the
same year at 25 with evidence: 31 total, 1 won, 7 lost, 22 still open,
1 abandoned, span 78 days, decided win rate 0.125. The sealed capsule clone
still holds the first load at 16 evidence links. That nine-link gap is
deliberate evidence drift, kept visible instead of quietly rewriting the
sealed snapshot.

Eight analytical views sit on top of the table. One gives the monthly
rhythm across a full twelve month spine, so January to September show up as
the zeros they were. Another measures pace: median gap of one day, longest
silence of 27 days, ten entries in the densest seven days. The rest cover
results per technology, with win rates computed only over decided entries,
results per contest, and a lesson taxonomy. Proof leads that taxonomy at
13 of 31 lessons, ahead of polish at 6 and adoption at 5. Comparing the
warehouse numbers against the site's own computation caught a bug in my
pace view, where a duplicated window start date inflated the densest week
from 10 to 21. I fixed it in both places. If the archive is about evidence,
it should survive being checked.

The year is sealed with a zero-copy clone, `ARCHIVE_EVENTS_2026_CAPSULE`,
holding all 31 rows and the original 16 evidence links. Against the
resynced live table, row drift is zero and evidence drift is exactly the
nine links the later audit found, while the
`CAPSULE_2027` intentions table stands open and empty beside it, using the
same theme vocabulary as the lesson taxonomy. A Time Travel read 60 seconds
back returned the full ledger. And the reader role behind the site,
`ARCHIVE_READER`, holds exactly 11 grants: usage on the warehouse, database,
and schema, plus `SELECT` on the eight views. I verified the boundary with
secondary roles switched off: the views answer, the base tables refuse.

The Snowflake page runs six
allowlisted questions. A small read-only backend accepts a question id and
nothing else, signs a key-pair JWT as the views-only service user, runs the
fixed statement through the Snowflake SQL API, and caches the answer. The
warehouse is loaded and verified, and the public page is connected to it.
All six questions returned live warehouse rows through the deployed site on
31 December 2026. If the warehouse ever does not answer, the same answers
are computed from the committed snapshot with the same logic, and every
result carries a badge saying which source answered. No credential ever
reaches the browser or the repo, and a result is only labelled live when
rows actually come back from the warehouse.

The design is a glacier ledger: pale mist, dark ink, and Snowflake cyan
kept for queries and focus states. Coral means lost. Amber means still
waiting. Green shows up once, for the single win. One navigation switches
between five short views, and the whole thing was built mobile first, for
the phone the year was made on.

## Prize Categories

**Best use of Snowflake.** The warehouse is real. I loaded and verified it
on 31 December 2026 with all
31 entries. The work covers the warehouse schema and a two step load
pipeline shaped by what `COPY` transforms actually support, eight analytical
views covering rhythm, pace, outcomes, technology results, lesson taxonomy,
and contests, a question explorer that runs allowlisted SQL through a
views-only reader role whose boundary was tested against the base tables,
Time Travel over the ledger, and a zero-copy clone that seals the first
2026 load at 16 evidence links while the resynced live table verifies 25,
so the audit trail stays visible before 2027 begins. The full SQL package is in the repository
under `sql/`, numbered and runnable in order, with a resource monitor
capping credit use and the read-only backend beside it. The backend signs
key-pair JWTs as a views-only service user, with the private key held as a
platform secret. The deployed explorer answers live from the warehouse, with
the labelled snapshot kept only as a fallback, and every result badge says
which source answered.

---

Twenty-two entries are still waiting for an answer, so this year is not
finished yet. The ledger is kept either way. Next year I start from what
actually happened.
