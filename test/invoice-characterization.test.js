'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const coupons = require('../lib/coupons');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

function orderWith(options) {
  const opts = options || {};
  return {
    id: opts.id || 1,
    date: '15/03/2022',
    customer: 'Characterization Customer',
    status: 'completed',
    paymentMode: 'cash',
    coupon: opts.coupon || '',
    items: opts.items || [{
      id: 1,
      sku: 'TEST-001',
      name: 'Test item',
      hsn: opts.hsn || '1006',
      price: opts.price == null ? 1000 : opts.price,
      qty: opts.qty || 1
    }],
    subtotal: opts.subtotal == null ? 1000 : opts.subtotal,
    discount: opts.discount == null ? 0 : opts.discount,
    tax: opts.tax == null ? 50 : opts.tax,
    total: opts.total == null ? 1050 : opts.total
  };
}

test('CURRENT BEHAVIOUR: POS pricing applies HSN GST after the coupon discount', function () {
  const items = [{ id: 1, name: 'Rice', hsn: '1006', price: 1000, qty: 1 }];
  const totals = pricing.computeTotals(items, 'SAVE10');

  assert.equal(totals.subtotal, 1000);
  assert.equal(totals.discount, 100);
  assert.equal(totals.tax, 45);
  assert.equal(totals.total, 945);
  assert.deepEqual([totals.cgst, totals.sgst], [22.5, 22.5]);
});

test('invoice uses the same HSN rate and pre-tax coupon discount as POS pricing', function () {
  const order = orderWith({ coupon: 'SAVE10', hsn: '1006', discount: 100, tax: 45, total: 945 });
  const figures = invoice.computeInvoiceFigures(order);

  assert.equal(figures.rows[0].gstPercent, 5);
  assert.equal(figures.rows[0].lineTax, 45);
  assert.equal(figures.tax, 45);
  assert.equal(figures.discount, 100);
  assert.equal(figures.total, 945);
  assert.deepEqual([figures.cgst, figures.sgst], [22.5, 22.5]);
});

test('invoice figures match the amount and GST charged by POS pricing', function () {
  const items = [{ id: 1, name: 'Rice', hsn: '1006', price: 1000, qty: 1 }];
  const charged = pricing.computeTotals(items, 'SAVE10');
  const figures = invoice.computeInvoiceFigures(orderWith({
    items: items,
    coupon: 'SAVE10',
    subtotal: charged.subtotal,
    discount: charged.discount,
    tax: charged.tax,
    total: charged.total
  }));

  assert.equal(figures.subtotal, charged.subtotal);
  assert.equal(figures.discount, charged.discount);
  assert.equal(figures.tax, charged.tax);
  assert.equal(figures.cgst, charged.cgst);
  assert.equal(figures.sgst, charged.sgst);
  assert.equal(figures.total, charged.total);
  assert.equal(figures.rows[0].gstPercent, charged.lines[0].gstPercent);
  assert.equal(figures.rows[0].lineTax, charged.lines[0].tax);
});

test('invoice does not apply a coupon below its minimum order amount', function () {
  const items = [{ id: 1, name: 'Test item', hsn: '1006', price: 400, qty: 1 }];
  const validation = coupons.validate('WHOLESALE15', 400);
  const ledgerTotals = pricing.computeTotals(items, 'WHOLESALE15');
  const invoiceFigures = invoice.computeInvoiceFigures(orderWith({
    coupon: 'WHOLESALE15', price: 400, subtotal: 400,
    discount: ledgerTotals.discount, tax: ledgerTotals.tax, total: ledgerTotals.total
  }));

  assert.equal(validation.valid, false);
  assert.equal(ledgerTotals.discount, 0);
  assert.equal(invoiceFigures.discount, ledgerTotals.discount);
  assert.equal(invoiceFigures.tax, ledgerTotals.tax);
  assert.equal(invoiceFigures.total, ledgerTotals.total);
});

test('invoice applies the coupon maximum discount cap', function () {
  const items = [{ id: 1, name: 'Test item', hsn: '1006', price: 3000, qty: 1 }];
  const ledgerTotals = pricing.computeTotals(items, 'WHOLESALE15');
  const invoiceFigures = invoice.computeInvoiceFigures(orderWith({
    coupon: 'WHOLESALE15', price: 3000, subtotal: ledgerTotals.subtotal,
    discount: ledgerTotals.discount, tax: ledgerTotals.tax, total: ledgerTotals.total
  }));

  assert.equal(ledgerTotals.discount, 400);
  assert.equal(invoiceFigures.discount, 400);
  assert.equal(invoiceFigures.total, ledgerTotals.total);
});

test('invoice does not apply a configured coupon when it is inactive', function () {
  const items = [{ id: 1, name: 'Test item', hsn: '1006', price: 1000, qty: 1 }];
  const ledgerTotals = pricing.computeTotals(items, 'DIWALI20');
  const invoiceFigures = invoice.computeInvoiceFigures(orderWith({
    coupon: 'DIWALI20', price: 1000, subtotal: 1000,
    discount: ledgerTotals.discount, tax: ledgerTotals.tax, total: ledgerTotals.total
  }));

  assert.equal(coupons.validate('DIWALI20', 1000).valid, false);
  assert.equal(ledgerTotals.discount, 0);
  assert.equal(invoiceFigures.discount, ledgerTotals.discount);
  assert.equal(invoiceFigures.tax, ledgerTotals.tax);
  assert.equal(invoiceFigures.total, ledgerTotals.total);
});

test('GST reconciliation matches in-memory order totals calculated by POS pricing', function () {
  const item = { id: 1, name: 'Rice', hsn: '1006', price: 1000, qty: 1 };
  const totals = pricing.computeTotals([item], 'SAVE10');
  const order = orderWith({
    id: 42,
    items: [item],
    coupon: 'SAVE10',
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total
  });

  const result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.totalDelta, 0);
  assert.equal(result.rows[0].invoiceTax, totals.tax);
  assert.equal(result.rows[0].invoiceTotal, totals.total);
  assert.equal(result.rows[0].matched, true);
});
