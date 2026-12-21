# Proofs of the laws in src/payments.laws.ts. bend-ts writes each law's statement into
# laws-ts.bend and puts the proof of the same name right under it.
# Here the translated functions are P (proven-ts.bend) and the types are T (types.bend).

# Both sides compute to T.Paid{a}.
def first_pay_wins(a, b):
  {==}

def refund_returns_the_amount(a):
  {==}
