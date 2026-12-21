"""Import lesson 13 from the user's latest PDF without modifying the source."""
import argparse
import hashlib
import json
import runpy
import shutil
from pathlib import Path

from PIL import Image, ImageDraw

ROOT=Path(__file__).resolve().parents[2]
EXTRACT=runpy.run_path(str(Path(__file__).with_name('import-mp-lesson10.py')))['extract']
STEM='lekcja_13_uklady_rownan'
PREFIX={'zadania':'','praca_domowa':'zd','zadania_powtorkowe':'zp'}


def field(label,answer,**extra):
    return {'label':label,'prompt':label,'answer':answer,'math':True,'mathTools':['fraction'],**extra}


def interval(label,answer):
    return field(label,answer,control='interval',math=False,inputMode='text',
                 mathTools=['fraction','paren-left','paren-right','bracket-left','bracket-right','infinity','union'])


def quantity(label,answer,unit,unit_name,aliases):
    return field(label,answer,prompt=f'{label} ({unit_name})',suffix=unit,suffixAliases=aliases,
                 math=False,numericAnswer=True,mathTools=[],inputMode='decimal')


def specifications():
    return {
        'zadania':{
            '1':'C','2':['F','P'],'3':'B','4':[field('x','5'),field('y','1')],
            '5':'D','6':'A','7':[interval('Wartości parametru b','(-8;8)')],
            '8':{'type':'multi','answer':['B','E'],'options':list('ABCDEF'),'allOrNothing':True},
            '9':[quantity('Migdały','18','kg','kilogramy',['kilogramów','kilogramy']),quantity('Orzechy laskowe','30','kg','kilogramy',['kilogramów','kilogramy'])],
            '10':[quantity('Kwota na sprzęt','140000','zł','złote',['złotych','złote','PLN'])],
            '11':[field('Liczba biletów ulgowych','80',mathTools=[],inputMode='numeric')],
        },
        'praca_domowa':{
            '1':'D',
            '2':[field('Liczba rozwiązań','0',options=['0','1','nieskończenie wiele'],math=False,mathTools=[])],
            '3':[field('Punkt przecięcia','(3,1)',control='point',math=False,inputMode='text',placeholder='(x, y)',mathTools=['fraction','paren-left','paren-right'])],
            '4':'C','5':[quantity('Cena kurtki','500','zł','złote',['złotych','złote','PLN'])],
        },
        'zadania_powtorkowe':{
            '1':'C',
            '2':[quantity('Największe pole','144','m²','metry kwadratowe',['m2','m^2','metrów kwadratowych'])],
            '3':[interval('Zbiór rozwiązań','[-1/2;3]')],'4':'B',
        },
    }


HINTS={
    'zadania':[
        'Podstaw podane wartości x i y do pierwszego równania.',
        'Porównaj równania po pomnożeniu pierwszego przez -3.',
        'Podziel równania przez współczynniki, a następnie dodaj je stronami.',
        'Z drugiego równania wyznacz x i podstaw do pierwszego.',
        'Odczytaj przecięcia prostych z osią Oy oraz ich nachylenie.',
        'Podziel pierwsze równanie przez -2 i porównaj je z drugim.',
        'Dodaj i odejmij równania, a następnie zapisz warunki dodatniości x i y.',
        'Połowa obwodu jest sumą długości boków. Uwzględnij, który bok jest dłuższy.',
        'Zapisz równanie łącznej masy i równanie łącznego kosztu.',
        'Suma kwot wynosi 360 000 zł. Drugie równanie opisz za pomocą podanych procentów.',
        'Najpierw oblicz wpływy przed odliczeniem kosztów organizacji.',
    ],
    'praca_domowa':[
        'Podstaw x i y do obu równań, pamiętając o kwadracie parametru.',
        'Pomnóż pierwsze równanie przez 2 i porównaj prawe strony.',
        'Wyznacz y z pierwszego równania i podstaw do drugiego.',
        'Zakup 12 kajaków uwzględnij wewnątrz nawiasu mnożonego przez 3.',
        'Zapisz równanie sumy cen oraz sumy kwot zaoszczędzonych na obniżkach.',
    ],
    'zadania_powtorkowe':[
        'Oś symetrii leży w połowie między miejscami zerowymi.',
        'Największe pole przy stałym obwodzie ma kwadrat.',
        'Rozłóż trójmian na czynniki i sprawdź jego znak między miejscami zerowymi.',
        'Zapisz podwójną nierówność i policz liczby całkowite w otrzymanym przedziale.',
    ],
}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--pdf',required=True,type=Path)
    parser.add_argument('--contact-dir',required=True,type=Path)
    args=parser.parse_args();specs=specifications();images,records=EXTRACT(args.pdf)
    expected={(part,key) for part,items in specs.items() for key in items}
    if set(images)!=expected:raise ValueError(f'Task mismatch: {set(images)^expected}')
    out=ROOT/'zadania/kurs/mp/lekcja_13';out.mkdir(parents=True,exist_ok=True);tasks=[]
    for part,items in specs.items():
        for index,(key,answer) in enumerate(items.items()):
            label={'zadania':'zadanie','praca_domowa':'zadanie domowe','zadania_powtorkowe':'zadanie powtórkowe'}[part]
            topic='układy równań' if part!='zadania_powtorkowe' else {'1':'funkcja kwadratowa','2':'optymalizacja','3':'nierówności','4':'wartość bezwzględna'}[key]
            task={'file':PREFIX[part]+key+'.webp','taskNumber':key,'title':f'Lekcja 13 - {label} {key}',
                  'level':'matura_podstawowa','coursePart':part,'topic':topic,'tags':['kurs',topic],
                  'difficulty':2,'maxPoints':records[(part,key)]['maxPoints'],'hint':HINTS[part][index]}
            if isinstance(answer,dict):task.update(answer)
            elif isinstance(answer,str):task.update(type='closed',options=list('ABCD'),answer=answer)
            elif all(isinstance(item,str) for item in answer):task.update(type='true_false',answer=answer,options=['P','F'])
            else:task.update(type='input',inputs=answer,inputColumns=min(2,len(answer)))
            images[(part,key)].save(out/task['file'],'WEBP',lossless=True,method=6);tasks.append(task)
    (out/(STEM+'.json')).write_text(json.dumps(tasks,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    shutil.copy2(args.pdf,out/(STEM+'.pdf'));args.contact_dir.mkdir(parents=True,exist_ok=True)
    for start in range(0,len(tasks),8):
        selected=tasks[start:start+8];sheet=Image.new('RGB',(1200,600*((len(selected)+1)//2)),'#e4e9ef');draw=ImageDraw.Draw(sheet)
        for index,task in enumerate(selected):
            with Image.open(out/task['file']) as image:
                image=image.convert('RGB');image.thumbnail((580,565));x=index%2*600;y=index//2*600
                draw.text((x+10,y+5),task['file'],fill='black');sheet.paste(image,(x+10,y+28))
        sheet.save(args.contact_dir/f'lekcja_13-{start//8+1}.png')
    report={'tasks':len(tasks),'parts':{part:len(items) for part,items in specs.items()},
            'points':sum(task['maxPoints'] for task in tasks),'pdf_sha256':hashlib.sha256(args.pdf.read_bytes()).hexdigest()}
    (args.contact_dir/'import-report.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8');print(json.dumps(report))


if __name__=='__main__':main()
