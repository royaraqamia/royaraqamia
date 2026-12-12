import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ConversionResult } from '../ConversionResult';
import { RATES_CONVERTER_COPY } from '../rates-converter-copy';

const copy = {
  newLira: RATES_CONVERTER_COPY.newLira,
  oldLira: RATES_CONVERTER_COPY.oldLira,
  stalePrefix: RATES_CONVERTER_COPY.stalePrefix,
  noConversion: RATES_CONVERTER_COPY.noConversion,
  emptyResult: RATES_CONVERTER_COPY.emptyResult,
};

function draw(outcome: Parameters<typeof ConversionResult>[0]['outcome']) {
  render(
    <ConversionResult
      outcome={outcome}
      targetCode="SAR"
      basisCaption={null}
      staleMarketAsOf={null}
      copy={copy}
    />
  );
  return screen.getByRole('status');
}

describe('ConversionResult', () => {
  it('paints a converted amount at money precision', () => {
    expect(draw({ kind: 'converted', result: 3.75, oldLiraAmount: null })).toHaveTextContent(
      '3.75'
    );
  });

  it('paints a typed zero as an amount, not as the dash', () => {
    const box = draw({ kind: 'converted', result: 0, oldLiraAmount: null });

    expect(box).toHaveTextContent('0.00');
    expect(box).not.toHaveTextContent(copy.emptyResult);
  });

  it('draws the dash for a blank amount and no error line', () => {
    const box = draw({ kind: 'blank' });

    expect(box).toHaveTextContent(copy.emptyResult);
    expect(box).not.toHaveTextContent(copy.noConversion);
  });

  it('draws the copy error when the pair has no rate', () => {
    expect(draw({ kind: 'unavailable' })).toHaveTextContent(copy.noConversion);
  });
});
