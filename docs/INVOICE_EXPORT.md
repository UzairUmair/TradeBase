# Invoice preview and export

Open an invoice and choose **Document preview**. Browse the ten thumbnails,
choose a design, and preview your invoice or the marked sample. Select
**Apply to this invoice** to remember an override, **Set as business default**
to change the default for that business on this installation, or **Use business
default** to clear an override. The existing cloud preferences contract does
not carry presentation settings. These choices live in account-scoped SQLite
and do not create a financial operation. The **Invoice templates** button on the invoice list also opens the business default selector.

A shared A4 renderer presents stored invoice numbers, currency, line values
and totals. Local balances use the same completed payments and credits as
the invoice screen. Local contact details fall back to saved profiles where
historical snapshots are unavailable. Cloud History can open eligible confirmed
invoices from the signed-in account’s cached snapshot without billing
authority, and suppresses balances when the snapshot cannot substantiate them.
Previously exported documents are unaffected by design changes.

On Android, **Share images to WhatsApp** opens the Android share sheet
with one 1600-pixel PNG per PDF page. Choose WhatsApp, WhatsApp Business,
or another compatible app. TradeBase gives receiving apps temporary read
access to the staged files. A normal share does not add an image to the
Gallery. The separate **Save images to Gallery** action is available on
Android 10 and later. Native PDF sharing and printing are available from
the same menu. Web uses the browser print dialog, including Save as PDF where
supported. Android image export uses the bundled font and does not require a
network connection once the invoice is available on the device.

To regenerate synthetic examples on a machine with Chrome:

```powershell
node scripts/render-invoice-examples.mjs <output-folder> <chrome-executable>
```

The examples use the same renderer as the mobile preview. They include a
one-page and a three-page invoice for each design. Chrome produced PDFs of
approximately 70–108 KB and 122–162 KB respectively. Poppler independently
checked the counts and rasterized the PDFs at 1600 pixels wide. Generation
including Chromium rendering and PNG screenshots took about 0.2–0.4 seconds
per fixture on the development PC.
