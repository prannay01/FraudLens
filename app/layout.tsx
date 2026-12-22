import "./style.css";
export const metadata = {
  title: "FraudLens | Transaction intelligence",
  description:
    "Inspect simulated payment risk with explainable machine learning.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
