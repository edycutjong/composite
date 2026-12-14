# Recorder gaps

The recorder (`apps/collector/raw-capture.mjs`) runs on a home Mac. Every raw file it writes is registered in the `raw_ticks` table once the deriver has
processed it. Querying that table for any pair of consecutive files more than 5 minutes apart (run 2026-12-14 about 07:30 WIB):

```sql
select tick_start, lag(tick_start) over (order by tick_start) as prev from raw_ticks order by tick_start;
-- keep rows where tick_start - prev > 5 minutes
```

| Gap start (UTC) | Gap end (UTC) | Length |
|---|---|---|
| 2026-12-13 02:16 | 2026-12-13 22:00 | 19.73 h |
| 2026-12-13 22:11 | 2026-12-13 22:31 | 0.33 h |

`raw_ticks` holds 1,947 files from 2026-12-11 20:03 UTC to 2026-12-14 00:31 UTC. There is no data for the two gaps above: the first is the Mac restarting and the recorder not
coming back until it was restarted by hand (the cause is recorded in our build notes, not in a file in this repository); the second is a restart. The calibration window (Sat 01:00–05:00 UTC) and the
Saturday snapshot of the Tape lie before both gaps. The final Tape run, over the whole weekend, will have nothing for these hours, and the report says what it covers.

Powered by [CoinGecko API](https://www.coingecko.com/en/api).
