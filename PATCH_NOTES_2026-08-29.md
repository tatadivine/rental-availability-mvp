# Patch notes — 2026-08-29

## Fixed

- Zillow rental-search results with `listingStatus: "other"` are retained when they came from the explicit Zillow For Rent search URLs.
- Zillow `listingType` supports both string and object/boolean-flag forms.
- Explicit sold, for-sale, off-market, removed, pending, and coming-soon rows are still rejected.
- StreetEasy no longer rejects records simply because `listingType` is missing.
- StreetEasy rejects explicit sale/off-market rows and supports `url`/`propertyUrl`, string/numeric prices, and common address shapes.
- Added source indexing diagnostics and final per-source matching counts to the server log and processing UI.

## Expected diagnostics

```text
[Zillow] Actor returned N rows; M rental-search candidates survived filtering
[Zillow] Candidates indexed for matching: M
[StreetEasy] Actor returned N rows; M rental candidates survived filtering; X explicit non-rental rows rejected
[StreetEasy] Candidates indexed for matching: M
[Matcher] Completed N properties; A available; Zillow matches=Z; StreetEasy matches=S; unmatched=U
```

No mock source is enabled by this patch.
