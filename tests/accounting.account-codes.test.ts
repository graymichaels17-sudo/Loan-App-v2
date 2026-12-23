import test from 'node:test';
import assert from 'node:assert/strict';
import { store, nextGLCode } from '../server/store.js';
import { createAccount } from '../server/models/accounting.js';

test('GL codes remain four digits and use the account type range', () => {
  const originalAccounts = store.accounts;
  store.accounts = [
    { id: 1, code: '1000', name: 'Cash', type: 'Asset', parent_id: null, is_control: 1 },
    { id: 2, code: '5000', name: 'Expense', type: 'Expense', parent_id: null, is_control: 0 },
  ];
  try {
    assert.equal(nextGLCode('Asset'), '1001');
    assert.equal(nextGLCode('Liability'), '2000');
    assert.equal(nextGLCode('Expense'), '5001');
  } finally {
    store.accounts = originalAccounts;
  }
});

test('creating a GL account without a code assigns the next available code for its type', () => {
  const originalAccounts = store.accounts;
  const originalCounters = store.counters;
  store.accounts = [
    { id: 1, code: '5000', name: 'Expense', type: 'Expense', parent_id: null, is_control: 0 },
    { id: 2, code: '5001', name: 'Existing Expense', type: 'Expense', parent_id: null, is_control: 0 },
  ];
  store.counters = {};
  try {
    const id = createAccount('', 'Office Supplies', 'Expense');
    assert.equal(store.accounts.find((account) => account.id === id && account.name === 'Office Supplies')?.code, '5002');
  } finally {
    store.accounts = originalAccounts;
    store.counters = originalCounters;
  }
});
