# Test Fixtures

## Conventions

- Amounts in PLN
- All people, companies, tax numbers and accounts are invented; accounts and KSeF numbers have valid checksums
- All data is fictional but follows real Polish bank/KSeF formats
- NIP numbers use valid checksum unless explicitly testing invalid NIP
- Transactions are cross-referenced: the same invoices appear in bank statements and XML fixtures

## Directories

- `mt940/` - MT940 (SWIFT) bank statement files: `ing-cp852.sta` (CP852 bytes, `~` subfields of 27 characters), `santander-wrapped.mt940x` (UTF-8, `>` subfields, lines wrapped at 65 characters), `sample.mt940` (SWIFT envelope, plain and 35-character subfields)
- `camt/` - ISO 20022 CAMT.052 and CAMT.053 files, versions .02 and .08
- `csv/` - CSV bank exports (mBank, ING, PKO BP, Santander)
- `xml/` - KSeF FA(3) invoice XML files

## Cross-reference

| Invoice | Amount | Seller NIP | Appears in |
|---------|--------|-----------|------------|
| FV/2026/03/001 | 1 230,00 PLN | 5213456784 | `sample.mt940`, all CSVs, invoice-simple.xml |
| FV/2026/03/003 | 7 800,00 PLN | 8971234561 | all CSVs, invoice-multi-line.xml |
| FV/2026/03/005 | 22 500,00 PLN | 7000000676 | ING, PKO, Santander CSVs |

## Invalid NIP fixture

- `xml/invoice-invalid-nip.xml` uses NIP `1234567890` which has an invalid checksum (expected for validation testing)
