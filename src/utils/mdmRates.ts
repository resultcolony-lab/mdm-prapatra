import { RateChart } from '../types/mdm';

export const OFFICIAL_DEFAULT_RATES: RateChart = {
  effectiveDate: '01-05-2025 से प्रभावी',
  class1to5: {
    dal: {
      id: 'dal',
      name: 'दाल',
      weightGram: 20,
      ratePerKg: 120.0,
      costPerChild: 2.4, // 20g / 1000 * 120 = 2.40
    },
    sabji: {
      id: 'sabji',
      name: 'सब्जी',
      weightGram: 50,
      ratePerKg: 28.0,
      costPerChild: 1.4, // 50g / 1000 * 28 = 1.40
    },
    tel: {
      id: 'tel',
      name: 'तेल',
      weightGram: 5,
      ratePerKg: 160.0,
      costPerChild: 0.8, // 5g / 1000 * 160 = 0.80
    },
    masala: {
      id: 'masala',
      name: 'मसाला / नमक',
      weightGram: 5,
      ratePerKg: 135.0,
      costPerChild: 0.68, // 5g / 1000 * 135 = 0.675 ≈ 0.68
    },
    jalawan: {
      id: 'jalawan',
      name: 'जलावन',
      weightGram: 100,
      ratePerKg: 15.0,
      costPerChild: 1.5, // 100g / 1000 * 15 = 1.50
    },
    totalCostPerChild: 6.78, // 2.40 + 1.40 + 0.80 + 0.68 + 1.50 = 6.78
    riceGramPerChild: 100, // 100 Gram rice
  },
  class6to8: {
    dal: {
      id: 'dal',
      name: 'दाल',
      weightGram: 30,
      ratePerKg: 120.0,
      costPerChild: 3.6, // 30g / 1000 * 120 = 3.60
    },
    sabji: {
      id: 'sabji',
      name: 'सब्जी',
      weightGram: 75,
      ratePerKg: 28.0,
      costPerChild: 2.1, // 75g / 1000 * 28 = 2.10
    },
    tel: {
      id: 'tel',
      name: 'तेल',
      weightGram: 7.5,
      ratePerKg: 160.0,
      costPerChild: 1.2, // 7.5g / 1000 * 160 = 1.20
    },
    masala: {
      id: 'masala',
      name: 'मसाला / नमक',
      weightGram: 7.5,
      ratePerKg: 135.0,
      costPerChild: 1.02, // 7.5g / 1000 * 135 = 1.0125 (adjusted to ₹1.02)
    },
    jalawan: {
      id: 'jalawan',
      name: 'जलावन',
      weightGram: 150,
      ratePerKg: 15.0,
      costPerChild: 2.25, // 150g / 1000 * 15 = 2.25
    },
    totalCostPerChild: 10.17, // 3.60 + 2.10 + 1.20 + 1.02 + 2.25 = 10.17
    riceGramPerChild: 150, // 150 Gram rice
  },
};

/**
 * Exact 2-decimal currency rounding utility
 */
export function round2(num: number): number {
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function formatINR(val: number): string {
  if (isNaN(val) || val === null || val === undefined) return '0.00';
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatKg(val: number): string {
  if (isNaN(val) || val === null || val === undefined) return '0.000';
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
}
