import Base

type PaymentState is Data:
  Pending{}
  Paid{amountCents: Nat}

type Color is Data:
  Red{}
  Green{}
