"""Import the user's December 14 exports without changing the source PDFs."""
import argparse
import hashlib
import json
import runpy
import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT=Path(__file__).resolve().parents[2]
EXTRACT=runpy.run_path(str(Path(__file__).with_name('import-mp-lesson10.py')))['extract']
PART_PREFIX={'zadania':'','praca_domowa':'zd','zadania_powtorkowe':'zp'}
INTERVAL_TOOLS=['fraction','paren-left','paren-right','bracket-left','bracket-right','infinity','union']


def field(label,answer,**extra):
    return {'label':label,'prompt':label,'answer':answer,'math':True,'mathTools':['fraction'],**extra}


def interval(answer,label='Zbiór rozwiązań'):
    return field(label,answer,control='interval',math=False,inputMode='text',mathTools=INTERVAL_TOOLS)


def formula(answer,label='Postać ogólna'):
    return field(label,answer,math=False,inputMode='text',mathTools=['fraction','square'])


def values(answer,label='Rozwiązania'):
    return interval(answer,label)


def dimensions(*items):
    names={'m':'metry','m²':'metry kwadratowe','cm':'centymetry','cm²':'centymetry kwadratowe'}
    return [field(label,answer,suffix=unit,prompt=f'{label} ({names[unit]})',
                  suffixAliases=[unit.replace('²','2'),unit.replace('²','^2')] if '²' in unit else [])
            for label,answer,unit in items]


def specifications():
    eleven={
        'zadania':{
            '1':'A','2':'C','3':'B','4':'D','5':['P','F'],
            '6':[interval('[-1;4)')],'7':'B','8':[interval('(0;3)')],
            '9':[interval('(-4;2)')],'10':[interval('(-inf;1] U [5;inf)')],
            '11':[interval('∅')],'12':[formula('-1/2*x^2+2*x+6')],
        },
        'praca_domowa':{
            '1':'C','2':'A','3':[interval('[-3;4)')],
            '4':[values('{-3;-2;-1;0;1}','Rozwiązania całkowite')],
            '5':[interval('(-inf;-1/2] U [4;inf)')],
            '6':[interval('[-3;5]')],'7':[interval('R')],
            '8':[formula('2*x^2-16*x+14')],
        },
        'zadania_powtorkowe':{
            '1':'D','2':'B',
            '3':[formula('-2*(x-1)^2+8','Postać kanoniczna'),values('{-1;3}','Miejsca zerowe')],
            '4':dimensions(('Pierwszy bok','10','m'),('Drugi bok','10','m'),('Największe pole','100','m²')),
        },
    }
    twelve={
        'zadania':{
            '1':'C','2':'B','3':['P','F'],'4':'C','5':[formula('-2*x-1','Wyrażenie')],
            '6':[values('{-4/3;4}')],'7':'B','8':'D','9':'A','10':'C','11':'B','12':'D',
            '13':[field('Rozwiązania całkowite','13'),field('Rozwiązania dodatnie','8')],
            '14':[interval('(-inf;-4/3] U [2;inf)'),values('{-4;-3;-2;2;3;4}','Liczby całkowite z przedziału [-4, 4]')],
        },
        'praca_domowa':{
            '1':'A','2':[values('{-11;3}')],'3':'B','4':'B','5':'D','6':'C',
            '7':[interval('(-inf;-2) U (7;inf)')],
        },
        'zadania_powtorkowe':{
            '1':'A','2':'B','3':[interval('(1/2;3)')],
            '4':dimensions(('Bok prostopadły do muru','9','m'),('Bok wzdłuż muru','18','m'),('Największe pole','162','m²')),
        },
    }
    a={'zadania':{
        **dict(zip(map(str,range(1,7)),['C','B','A','D','B','A'])),
        '7':[formula('1/2*x^2+2*x-6'),values('{-6;2}','Miejsca zerowe')],
        '8':[formula('-2*x+5','Wzór funkcji'),field('Miejsce zerowe','5/2')],
        '9':[formula('-2*x^2-4*x+6'),values('{-3;1}','Miejsca zerowe')],
        '10':dimensions(('Długość x','8','m'),('Długość y','3','m'),('Długość 3y','9','m'),('Największe łączne pole','96','m²')),
    }}
    b={'zadania':{
        **dict(zip(map(str,range(1,7)),['D','D','C','A','B','B'])),
        '7':[field('y_min','-5'),field('x dla którego zachodzi y_min','2'),
             field('y_max','13'),field('x dla którego zachodzi y_max','5')],
        '8':[interval('R \\ {-3;2}','Dziedzina'),field('Punkt przecięcia','(3,2/3)',control='point',math=False,inputMode='text',placeholder='(x, y)',mathTools=['fraction'])],
        '9':[interval('(9;inf)','Wartości parametru m')],
        '10':dimensions(('Szerokość plakatu','28','cm'),('Wysokość plakatu','32','cm'),('Największe pole wydruku','484','cm²')),
    }}
    return [
        ('Lekcja 11 - Nierówności.pdf','lekcja_11','lekcja_11_nierownosci','nierówności',11,eleven),
        ('Lekcja 12 - Wartość bezwzględna.pdf','lekcja_12','lekcja_12_wartosc_bezwzgledna','wartość bezwzględna',12,twelve),
        ('Kurs matura podstawowa test A lekcje 7-10.pdf','test_lekcje_7_10','test_lekcje_7_10','powtórka z lekcji 7-10',None,a),
        ('Kurs matura podstawowa test B lekcje 7-10.pdf','test_lekcje_7_10_b','test_lekcje_7_10_b','powtórka z lekcji 7-10',None,b),
    ]


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--pdf-dir',required=True,type=Path)
    parser.add_argument('--contact-dir',required=True,type=Path)
    parser.add_argument('--lessons',type=int,nargs='+',choices=[11,12])
    args=parser.parse_args();args.contact_dir.mkdir(parents=True,exist_ok=True)
    report=[]
    for source,directory,stem,topic,number,specs in specifications():
        if args.lessons and number not in args.lessons:continue
        pdf=args.pdf_dir/source;out=ROOT/'zadania/kurs/mp'/directory
        images,records=EXTRACT(pdf)
        expected={(part,key) for part,items in specs.items() for key in items}
        if set(images)!=expected:raise ValueError(f'Task mismatch in {source}: {set(images)^expected}')
        out.mkdir(parents=True,exist_ok=True);tasks=[]
        for part,items in specs.items():
            for key,answer in items.items():
                is_test=number is None
                file=('' if is_test else PART_PREFIX[part])+key+'.webp'
                label={'zadania':'zadanie','praca_domowa':'zadanie domowe','zadania_powtorkowe':'zadanie powtórkowe'}[part]
                task={'file':file,'taskNumber':key,'title':f'Lekcja {number} - {label} {key}' if number else f'Zadanie {key}',
                      'level':'matura_podstawowa','coursePart':'praca_domowa' if is_test else part,
                      'topic':topic if part!='zadania_powtorkowe' else 'własności funkcji',
                      'tags':['kurs','test 7-10' if is_test else topic],
                      'difficulty':2,'maxPoints':records[(part,key)]['maxPoints']}
                if isinstance(answer,str):task.update(type='closed',options=['A','B','C','D'],answer=answer)
                elif all(isinstance(item,str) for item in answer):task.update(type='true_false',answer=answer,options=['P','F'])
                else:task.update(type='input',inputs=answer,inputColumns=3 if len(answer)==3 else min(2,len(answer)))
                if is_test:
                    task.update(activityType='test',theme='checkpoint-blue')
                    if int(key)>=7:task.update(teacherGraded=True)
                else:
                    if part=='zadania_powtorkowe':
                        task['hint']='Skorzystaj z własności wykresu i wzorów funkcji.'
                    elif number==11:
                        quadratic=int(key)>=7 if part=='zadania' else int(key)>=5
                        task['hint']='Wyznacz miejsca zerowe i skorzystaj z własności paraboli.' if quadratic else 'Przy dzieleniu przez liczbę ujemną zmień zwrot nierówności.'
                    else:
                        task['hint']='Zapisz dwa warunki wynikające z wartości bezwzględnej i uwzględnij końce przedziałów.' if int(key)>=6 else 'Rozpatrz znaki wyrażeń wewnątrz wartości bezwzględnych.'
                tasks.append(task)
                images[(part,key)].save(out/file,'WEBP',lossless=True,method=6)
        (out/(stem+'.json')).write_text(json.dumps(tasks,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        shutil.copy2(pdf,out/(stem+'.pdf'))
        # Contact sheets include every imported body, with readable task identifiers.
        for start in range(0,len(tasks),8):
            subset=tasks[start:start+8];cell_w,cell_h=600,600
            sheet=Image.new('RGB',(cell_w*2,cell_h*((len(subset)+1)//2)),'#e4e9ef');draw=ImageDraw.Draw(sheet)
            for i,task in enumerate(subset):
                image=Image.open(out/task['file']).convert('RGB');image.thumbnail((cell_w-20,cell_h-35))
                x=(i%2)*cell_w;y=(i//2)*cell_h;draw.text((x+10,y+5),task['file'],fill='black')
                sheet.paste(image,(x+10,y+28))
            sheet.save(args.contact_dir/f'{directory}-{start//8+1}.png')
        report.append({'directory':directory,'tasks':len(tasks),'parts':{part:len(items) for part,items in specs.items()},
                       'maxPoints':sum(t['maxPoints'] for t in tasks),'pdf_sha256':hashlib.sha256(pdf.read_bytes()).hexdigest()})
    (args.contact_dir/'import-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(report,ensure_ascii=False,indent=2))


if __name__=='__main__':main()
