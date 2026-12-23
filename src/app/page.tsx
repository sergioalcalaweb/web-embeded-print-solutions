import Link from "next/link";

export default function Home() {
  return (
    <main style={{ padding: 32, maxWidth: 640, margin: "0 auto", lineHeight: 1.6 }}>
      <h1 style={{ fontSize: 24, marginBottom: 12 }}>PoC: printing embedded in iOS</h1>
      <p>
        The test route is <Link href="/print"><strong>/print</strong></Link>. It has a button that
        calls <code>window.print()</code> and <code>@media print</code> styles.
      </p>
    </main>
  );
}
