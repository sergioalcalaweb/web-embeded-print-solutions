import type { Metadata } from "next";
import PrintButton from "./PrintButton";
import styles from "./print.module.css";

export const metadata: Metadata = { title: "Print test" };

const items = [
  { sku: "A-100", name: "Consulting services", qty: 2, price: 1500 },
  { sku: "B-220", name: "Annual license", qty: 1, price: 4200 },
  { sku: "C-310", name: "Technical support (hours)", qty: 6, price: 350 },
];

const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

export default function PrintPage() {
  const subtotal = items.reduce((s, i) => s + i.qty * i.price, 0);
  const tax = subtotal * 0.16;

  return (
    <div className={styles.page}>
      {/* Screen only */}
      <header className={`${styles.appBar} ${styles.screenOnly}`}>
        <span>My App · Dashboard</span>
        <nav>Home · Orders · Settings</nav>
      </header>

      <div className={styles.screenOnly}>
        <div className={styles.notice}>
          This bar, this notice and the buttons are hidden when printing and in the PDF. The document below
          changes style (no shadows, black and white, footer) thanks to <code>@media print</code>.
        </div>
        <PrintButton />
      </div>

      {/* Document */}
      <article className={styles.doc}>
        <div className={styles.docHeader}>
          <div>
            <h1>Quote #2026-0042</h1>
            <p>Date: 12/21/2026</p>
          </div>
          <div className={styles.badge}>PENDING</div>
        </div>

        <section className={styles.parties}>
          <div>
            <h2>Customer</h2>
            <p>Demo Company Inc.</p>
            <p>100 Main Street</p>
          </div>
          <div>
            <h2>Vendor</h2>
            <p>Sample Vendor LLC</p>
            <p>123 Sample Avenue</p>
          </div>
        </section>

        <table className={styles.table}>
          <thead>
            <tr>
              <th>SKU</th>
              <th>Description</th>
              <th>Qty</th>
              <th>Price</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.sku}>
                <td>{i.sku}</td>
                <td>{i.name}</td>
                <td>{i.qty}</td>
                <td>{money(i.price)}</td>
                <td>{money(i.qty * i.price)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={4}>Subtotal</td><td>{money(subtotal)}</td></tr>
            <tr><td colSpan={4}>Tax 16%</td><td>{money(tax)}</td></tr>
            <tr className={styles.total}><td colSpan={4}>Total</td><td>{money(subtotal + tax)}</td></tr>
          </tfoot>
        </table>

        {/* Print only */}
        <footer className={styles.printOnly}>
          Printed from the PoC · This text only appears in the printed version.
        </footer>
      </article>
    </div>
  );
}
