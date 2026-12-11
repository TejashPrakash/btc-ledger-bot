import fs from 'node:fs';

const variants = [
  { name: 'Baseline (Z=2.5, no filter)', z: 2.5, filter: 'none' },
  { name: 'Cross-Asset Cheapest (Z=2.5)', z: 2.5, filter: 'cross_cheapest' },
  { name: 'Cross-Asset Cheapest (Z=2.2)', z: 2.2, filter: 'cross_cheapest' },
  { name: 'Cross-Asset Cheapest (Z=2.8)', z: 2.8, filter: 'cross_cheapest' },
  { name: 'Cross-Asset Cheapest + Vol Filter', z: 2.5, filter: 'cross_vol' },
];

console.log("Variants defined.");
