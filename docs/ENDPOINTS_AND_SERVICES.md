# StockMate — IPC Endpoints & Services Reference

StockMate (T. S. P Enterprises) is a 100% offline Electron desktop application backed by SQLite (`better-sqlite3`). There is no HTTP/REST server; instead, the React frontend communicates with the Electron main process via **53 IPC endpoints** exposed on `window.api` (`electron/preload.js` → `electron/main.js`).

---

## 1. Electron IPC Endpoints (`window.api.*`)

### Shop Profile & Users

| Method | Signature | Description | Handler Location |
| :--- | :--- | :--- | :--- |
| `getShopProfile` | `getShopProfile()` | Fetch shop name, address, phone, GSTIN, and logo | `electron/main.js:365` |
| `updateShopProfile` | `updateShopProfile(profile)` | Save shop profile details and uploaded logo | `electron/main.js:369` |
| `getUsers` | `getUsers()` | List all staff/admin user accounts | `electron/main.js:817` |
| `addUser` | `addUser(user)` | Create a new user account | `electron/main.js:821` |
| `updateUser` | `updateUser(user)` | Update user details or role | `electron/main.js:833` |
| `deleteUser` | `deleteUser(id)` | Remove a user by ID | `electron/main.js:851` |

### Inventory, Catalog & Units

| Method | Signature | Description | Handler Location |
| :--- | :--- | :--- | :--- |
| `getItems` | `getItems()` | Fetch all catalog items | `electron/main.js:389` |
| `searchItems` | `searchItems(query)` | Search items by name, SKU, or barcode | `electron/main.js:393` |
| `getOutOfStockItems` | `getOutOfStockItems()` | List items at or below zero stock | `electron/main.js:787` |
| `addItem` | `addItem(item)` | Add a new inventory item | `electron/main.js:407` |
| `updateItem` | `updateItem(item)` | Edit item details, stock, pricing, or bin | `electron/main.js:434` |
| `deleteItem` | `deleteItem(id)` | Delete an item by ID | `electron/main.js:462` |
| `bulkImportItems` | `bulkImportItems(items)` | Batch insert/update items (used by Excel import) | `electron/main.js:598` |
| `getCustomUnits` | `getCustomUnits()` | List user-defined measurement units | `electron/main.js:793` |
| `addCustomUnit` | `addCustomUnit(name)` | Add a custom measurement unit | `electron/main.js:795` |
| `deleteCustomUnit` | `deleteCustomUnit(name)` | Remove a custom measurement unit | `electron/main.js:808` |

### Racks & Warehouse Locator

| Method | Signature | Description | Handler Location |
| :--- | :--- | :--- | :--- |
| `getRacks` | `getRacks()` | Fetch all racks and bin mappings | `electron/main.js:468` |
| `addRack` | `addRack(rack)` | Create a rack with shelves/bins | `electron/main.js:499` |
| `updateRack` | `updateRack(rack)` | Modify rack layout or bins | `electron/main.js:546` |
| `deleteRack` | `deleteRack(code)` | Delete a rack by rack code | `electron/main.js:531` |
| `moveItemToBin` | `moveItemToBin(itemId, binCode)` | Reassign an item to a different bin | `electron/main.js:586` |

### POS Billing, Invoices & Returns

| Method | Signature | Description | Handler Location |
| :--- | :--- | :--- | :--- |
| `getInvoices` | `getInvoices()` | Fetch all sales invoices | `electron/main.js:673` |
| `getInvoicesPage` | `getInvoicesPage(opts)` | Paginated and filtered invoice list | `electron/main.js:677` |
| `createInvoice` | `createInvoice(invoice)` | Commit bill and deduct stock atomically | `electron/main.js:697` |
| `processReturn` | `processReturn(payload)` | Process item return, refund, and restock | `electron/main.js:752` |
| `getInvoiceReturns` | `getInvoiceReturns(invoiceId)` | Fetch return records for a specific invoice | `electron/main.js:745` |
| `getReturns` | `getReturns()` | List all return records | `electron/main.js:748` |
| `saveDraftBills` | `saveDraftBills(dataStr)` | Persist open POS tabs to SQLite for crash recovery | `electron/main.js:1200` |
| `getDraftBills` | `getDraftBills()` | Restore saved POS draft tabs on startup | `electron/main.js:1214` |
| `clearDraftBills` | `clearDraftBills()` | Clear saved POS drafts | `electron/main.js:1223` |

### Vendors & Purchase Orders

| Method | Signature | Description | Handler Location |
| :--- | :--- | :--- | :--- |
| `getVendors` | `getVendors()` | List all suppliers | `electron/main.js:1037` |
| `addVendor` | `addVendor(vendor)` | Add a new supplier | `electron/main.js:1041` |
| `deleteVendor` | `deleteVendor(id)` | Delete a supplier by ID | `electron/main.js:1053` |
| `getPurchaseOrders` | `getPurchaseOrders()` | Fetch all purchase orders | `electron/main.js:861` |
| `getPurchaseOrdersPage` | `getPurchaseOrdersPage(opts)` | Paginated and filtered purchase orders | `electron/main.js:865` |
| `createPurchaseOrder` | `createPurchaseOrder(po)` | Create a new purchase order | `electron/main.js:920` |
| `updatePurchaseOrder` | `updatePurchaseOrder(po)` | Edit purchase order items or amounts | `electron/main.js:940` |
| `updatePurchaseOrderStatus` | `updatePurchaseOrderStatus(id, status, received)` | Mark PO received/cancelled and update stock | `electron/main.js:985` |
| `deletePurchaseOrder` | `deletePurchaseOrder(id)` | Delete a purchase order by ID | `electron/main.js:1032` |

### Finance & Day Closing

| Method | Signature | Description | Handler Location |
| :--- | :--- | :--- | :--- |
| `getExpenses` | `getExpenses()` | List all expenses | `electron/main.js:1059` |
| `getExpensesPage` | `getExpensesPage(opts)` | Paginated and filtered expenses | `electron/main.js:1063` |
| `addExpense` | `addExpense(expense)` | Record a new expense | `electron/main.js:1080` |
| `deleteExpense` | `deleteExpense(id)` | Delete an expense by ID | `electron/main.js:1086` |
| `getDayClosings` | `getDayClosings()` | Fetch daily register closing logs | `electron/main.js:1091` |
| `recordDayClosing` | `recordDayClosing(closing)` | Save end-of-day cash/register reconciliation | `electron/main.js:1095` |

### Database Maintenance

| Method | Signature | Description | Handler Location |
| :--- | :--- | :--- | :--- |
| `getDatabasePath` | `getDatabasePath()` | Return the active `billing.db` path | `electron/main.js:1125` |
| `backupDatabase` | `backupDatabase()` | Export a live SQLite backup (`.bak`) | `electron/main.js:1127` |
| `restoreDatabase` | `restoreDatabase()` | Atomic WAL-safe restore from a backup file | `electron/main.js:1141` |
| `seedDemoData` | `seedDemoData()` | Load sample hardware store dataset | `electron/main.js:1176` |
| `resetDatabase` | `resetDatabase()` | Wipe all tables to a clean state | `electron/main.js:1180` |

### Printing & PDF Export

| Method | Signature | Description | Handler Location |
| :--- | :--- | :--- | :--- |
| `getPrinters` | `getPrinters()` | List OS-installed printers | `electron/main.js:1311` |
| `printInvoice` | `printInvoice(opts)` | Silent or dialog thermal/A4/A5 printing | `electron/main.js:1341` |
| `exportInvoicePdf` | `exportInvoicePdf(opts)` | Save an invoice as a PDF file | `electron/main.js:1416` |

---

## 2. Frontend & Shared Services (`src/lib/`)

| Service Module | File | Responsibility |
| :--- | :--- | :--- |
| **Browser Fallback Service** | `src/lib/browserFallback.js` | `localStorage`-backed polyfill mirroring `window.api` when running outside Electron (e.g., Vite browser preview). |
| **Export Service** | `src/lib/exportUtils.js` | Excel (`.xlsx`) and PDF report generation via `exceljs` and `jspdf`. |
| **Print Config Service** | `src/lib/printConfig.js` | Paper size (`58mm`, `80mm`, `A4`, `A5`), printer selection, and receipt layout configuration. |
| **Units & Conversion Service** | `src/lib/units.js` | Unit conversions (`PCS`, `KGS`, `MTR`, `PKT`, and custom units) and quantity formatting. |
| **Return Math Service** | `src/lib/returnMath.js` | Shared between Electron main and React UI to compute proportional return refunds and restock quantities. |
| **Fuzzy Search Service** | `src/lib/fuzzySearch.js` | Bilingual (English + Tamil) product search matching. |
| **Logo Utility** | `src/lib/logoUtils.js` | Shop logo image processing and validation for Settings, sidebar, and printed bills. |
| **Rack Category Utility** | `src/lib/rackCategory.js` | Rack/bin categorization and helper logic for the warehouse locator. |
| **Date Utility** | `src/lib/dateUtils.js` | Date formatting, ranges, and timezone-safe helpers for reports and billing. |
| **Input Rules Utility** | `src/lib/inputRules.js` | Input validation and sanitization rules across forms. |
