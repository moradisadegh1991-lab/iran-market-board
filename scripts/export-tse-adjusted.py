#!/usr/bin/env python3
"""Print an adjusted-close archive for Market ingest, using finpy-tse."""
import argparse
import json
from datetime import date

import finpy_tse


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("symbols", nargs="+")
    args = parser.parse_args()
    if len(args.symbols) > 450:
        parser.error("At most 450 symbols per archive.")

    symbols = {}
    for symbol in dict.fromkeys(args.symbols):
        frame = finpy_tse.Get_Price_History(
            stock=symbol, ignore_date=True, adjust_price=True, double_date=True
        )
        if not {"Date", "Adj Final"}.issubset(frame.columns):
            parser.error(f"{symbol}: expected Gregorian Date and Adj Final columns.")
        rows = [
            {"date": date.fromisoformat(str(day)[:10]).isoformat(), "adjustedClose": float(close)}
            for day, close in frame[["Date", "Adj Final"]].itertuples(index=False, name=None)
        ]
        if not rows:
            parser.error(f"{symbol}: no adjusted prices.")
        symbols[symbol] = sorted(rows, key=lambda row: row["date"])[-400:]
    print(json.dumps({"kind": "tse-adjusted", "symbols": symbols}, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
