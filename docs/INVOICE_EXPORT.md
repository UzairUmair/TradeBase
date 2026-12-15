# Invoice preview and export

Open an invoice and choose **Document preview**. Browse the ten thumbnails,
choose a design, and preview your invoice or the marked sample. Select
**Apply to this invoice** to remember a device-local override, or **Use
business default** to clear it. The business owner can select **Set as
business default** in the preview or in **Invoice templates** on the invoice
list.

Build 10 saves the business default in account-scoped SQLite immediately and
uploads it automatically through the authenticated TradeBase Worker. The
default is shared with other authorized installations of the same business.
A new installation or a reinstalled app loads it when that business's
invoice templates or Cloud History is opened online. The app keeps the
downloaded choice for offline preview and export. The invoice and any files
needed for its presentation should already be available locally.

**Cloud sync pending** means the change is still queued on that installation.
The queue survives closing and reopening the app. A retry after a lost
response uses the same operation ID, and a newer local choice is retained
while an earlier save is being acknowledged. If another phone has already
saved a conflicting revision, the app loads the cloud choice and displays
a message so the owner can choose again. Presentation preferences are
business-scoped and use no financial operations or billing-device transfer.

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

## Android build 9 verification

The signed APK upgraded the disposable Android API 36 x86_64 emulator in
place. The APK includes arm64-v8a and x86_64. SHA-256 is
`cfd48e479f59cb62c7395b15b3f2701faa9d49503e5149dcd9cf19f63e65daef`.

The installed app reopened the authorized synthetic Cloud History invoice
`INV-000001` and displayed PKR 19.00 total, PKR 4.50 paid, and PKR 14.50 due.
With airplane mode active and Wi-Fi disabled, the WhatsApp shortcut opened
the Android image chooser with a readable preview. After cancelling the
chooser, explicit Gallery save produced a 1600 × 2258 PNG of 147,684 bytes.
The PDF action opened the Android chooser for `INV-000001.pdf`. The emulator’s
network setting was restored after the test.

WhatsApp and WhatsApp Business were absent from the emulator. Physical-device
recipient selection, native multiple-attachment handoff, and iOS operation
remain unverified. The desktop fixture pack verifies the three-page PDF and
page-by-page PNG outputs for all ten templates.
