import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  outputFileTracingIncludes: {
    '/api/reports': ['./public/msp-logo.png'],
    '/api/reports/preview': ['./public/msp-logo.png'],
    '/api/email/send': ['./public/msp-logo.png', './public/data/phone-bill-reimbursements.csv'],
    '/api/courier/bills/*/prepared': ['./public/msp-logo.png'],
    '/api/phone-bills/pdf': ['./public/msp-logo.png', './public/data/phone-bill-reimbursements.csv'],
    '/api/user-guides/*': ['./docs/instruction-guides/*.pdf', './docs/instruction-guides/*-guide-page-*.png'],
  },
};

export default nextConfig;
