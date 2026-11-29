from fractions import Fraction
from decimal import Decimal,localcontext,ROUND_HALF_UP
import re
import sympy as sp
from whiteboard_storage import BoardError
from calculators.solver import binomial_calculation


def calculate(data):
    if not isinstance(data,dict) or not isinstance(data.get("params"),dict):
        raise BoardError("Uzupełnij dane kalkulatora.")
    params=data["params"]
    def value(key,low=-1000,high=1000,integer=False):
        text=params.get(key,"")
        if not isinstance(text,str) or len(text)>40 or not re.fullmatch(r"[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:/[+-]?\d+)?",text.strip()):
            raise BoardError("Sprawdź wprowadzone liczby.")
        try:num=Fraction(text.strip().replace(",","."))
        except (ValueError,ZeroDivisionError):raise BoardError("Sprawdź wprowadzone liczby.") from None
        if not low<=num<=high or integer and num.denominator!=1:
            raise BoardError("Liczba poza dozwolonym zakresem.")
        return sp.Rational(num.numerator,num.denominator)
    mode=data.get("mode")
    if mode=="binomial":
        n,k=int(value("n",0,1000,True)),int(value("k",0,1000,True))
        if k>n:raise BoardError("Liczba k nie może być większa od n.")
        result,_steps=binomial_calculation(n,k)
        tex=rf"\binom{{{n}}}{{{k}}}={result}"
    elif mode=="newton":
        n=int(value("n",0,12,True));b=value("b",-100,100)
        polynomial=sp.expand((sp.Symbol("x")+b)**n)
        result=str(polynomial).replace("**","^")
        tex=rf"(x+({sp.latex(b)}))^{{{n}}}={sp.latex(polynomial)}"
    elif mode=="bernoulli":
        n,k=int(value("n",0,200,True)),int(value("k",0,200,True));p=value("p",0,1)
        if k>n:raise BoardError("Liczba k nie może być większa od n.")
        probability=sp.binomial(n,k)*p**k*(1-p)**(n-k)
        result=str(probability);tex=rf"P(X={k})={sp.latex(probability)}\approx {float(probability):.6g}"
    elif mode=="compound":
        capital=value("capital",0,1_000_000_000);p=value("p",0,100);n=int(value("n",0,100,True))
        with localcontext() as ctx:
            ctx.prec=80
            principal=Decimal(int(capital.p))/Decimal(int(capital.q))
            rate=Decimal(int(p.p))/Decimal(int(p.q))
            balance=principal*(1+rate/100)**n
            result=str(balance.quantize(Decimal('.01'),rounding=ROUND_HALF_UP))
        tex=rf"K_{{{n}}}={result}"
    elif mode=="quadratic":
        a,b,c=value("a"),value("b"),value("c")
        if a==0:raise BoardError("Współczynnik a nie może być zerem.")
        x=sp.Symbol("x");roots=sp.solveset(a*x*x+b*x+c,x,domain=sp.S.Reals)
        result=str(roots);tex=rf"x\in {sp.latex(roots)}"
    else:raise BoardError("Wybierz funkcję kalkulatora.")
    if len(str(result))>1000 or len(tex)>1200:raise BoardError("Wynik jest za długi. Zmniejsz wartości.")
    return {"result":str(result),"resultTex":tex}
