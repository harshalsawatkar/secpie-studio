export interface PaymentSummaryProps {
  formattedAmount: string;
  currencyCode: string;
  maskedLastFour: string;
  statusLabel: string;
}

export function PaymentSummaryCard({
  formattedAmount,
  currencyCode,
  maskedLastFour,
  statusLabel,
}: PaymentSummaryProps) {
  return (
    <section aria-label="Payment Summary">
      <h3>{statusLabel}</h3>
      <p>{`${formattedAmount} ${currencyCode}`}</p>
      <p>{`Instrument ending in ${maskedLastFour}`}</p>
    </section>
  );
}
