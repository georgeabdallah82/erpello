# Products in and out of a spreadsheet: what differs from the source

Kept from the source: nothing is saved before the person has seen what every row does, one problem stops the whole file, and an empty cell keeps what is there.

- **Excel files (.xlsx), not only CSV.** A CSV opened in Excel loses the zeros in front of a barcode and turns a long one into 5.28E+12. Export writes codes as text. The reader (`lib/xlsx.ts`) is our own, with no package, and stops at 24 MB unpacked. CSV still imports.
- **What is saved is exactly what was seen.** The preview has a stamp of the result and of the products it came from. Saving works everything out again under the product-code lock and refuses if the stamp differs.
- **The same rules as the product page.** Each row becomes the whole product and goes through `readProduct`, so a file can't save what the page would refuse. The source had its own, looser rules.
- **One kind of row.** A size or colour is a row with its own SKU and its product's SKU next to it. The source had nine extra "option" columns. A price list with only SKU and Price finds sizes too.
- **Column names and words are read in English and Arabic**, whichever language made the file.
- **Dollars only.** The source read "90000 LBP" as 90,000 dollars.
- **Saved in a few large statements.** The source saved each product by itself and stopped at 500 rows; this takes 2,000.
- **Stock is not imported.** It changes only through movements. Opening stock is counted in a stock take, which has its own Excel list (006-stock.md).
- **Left out:** photos, a separate file for categories (new ones can be added while importing), importing from a link, and undo. An export made before is the way back.
