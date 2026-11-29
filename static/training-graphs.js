(function(root){
    "use strict";
    const COLOR = "#702fa0";
    const LOW = -8, HIGH = 8;

    function linearGeometry(graph){
        const {numerator, denominator, intercept} = graph;
        if(!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator <= 0 ||
            !Number.isInteger(intercept) || Math.abs(intercept) >= HIGH){
            throw new Error("Invalid linear graph");
        }
        const slope = numerator / denominator;
        const crossings = slope ? [(LOW - intercept) / slope, (HIGH - intercept) / slope] : [LOW, HIGH];
        const left = Math.max(LOW, Math.min(...crossings));
        const right = Math.min(HIGH, Math.max(...crossings));
        return {low: LOW, high: HIGH, segment: [[left, slope * left + intercept], [right, slope * right + intercept]]};
    }

    function quadraticGeometry(graph){
        const {a,p,q} = graph;
        if(![a,p,q].every(Number.isFinite) || a === 0 || Math.abs(p) >= HIGH || Math.abs(q) >= HIGH){
            throw new Error("Invalid quadratic graph");
        }
        const value = x => a * (x-p) ** 2 + q;
        const curve = Array.from({length:257}, (_,index) => {
            const x = LOW + (HIGH-LOW) * index / 256;
            return [x,value(x)];
        });
        const points = [[p,q],[p+1,value(p+1)]].filter(([x,y]) => x > LOW && x < HIGH && y > LOW && y < HIGH);
        return {low:LOW, high:HIGH, curve, points};
    }

    function draw(canvas, graph, pixelRatio = 1){
        const geometry = graph.type === "quadratic" ? quadraticGeometry(graph) : linearGeometry(graph);
        const size = Math.max(180, canvas.getBoundingClientRect().width || 400);
        const ratio = Math.max(1, Math.min(3, Number(pixelRatio) || 1));
        canvas.width = canvas.height = Math.round(size * ratio);
        const context = canvas.getContext("2d");
        if(!context) throw new Error("Canvas is unavailable");
        context.setTransform(canvas.width / size, 0, 0, canvas.height / size, 0, 0);
        context.fillStyle = "white";
        context.fillRect(0, 0, size, size);

        // Match the square plot, margins and line styles in Lekcja_8_wykresy.py.
        const left = .065 * size, top = .04 * size, side = .895 * size;
        const right = left + side, bottom = top + side;
        const unit = side / (HIGH - LOW);
        const x = value => left + (value - LOW) * unit;
        const y = value => bottom - (value - LOW) * unit;
        const stroke = (points, color, width) => {
            context.beginPath();
            points.forEach(([px, py], index) => index ? context.lineTo(px, py) : context.moveTo(px, py));
            context.strokeStyle = color;
            context.lineWidth = width;
            context.stroke();
        };

        for(let tick = LOW + 1; tick < HIGH; tick++){
            stroke([[x(tick), top], [x(tick), bottom]], "#bbbbbb", .45);
            stroke([[left, y(tick)], [right, y(tick)]], "#bbbbbb", .45);
        }
        context.save();
        context.beginPath();
        context.rect(left, top, side, side);
        context.clip();
        stroke((geometry.curve || geometry.segment).map(([a, b]) => [x(a), y(b)]), COLOR, 1.5);
        for(const [px,py] of geometry.points || []){
            context.beginPath();
            context.arc(x(px), y(py), 3, 0, 2 * Math.PI);
            context.fillStyle = COLOR;
            context.fill();
        }
        context.restore();
        stroke([[left, y(0)], [right, y(0)]], "black", .9);
        stroke([[x(0), bottom], [x(0), top]], "black", .9);

        for(const points of [
            [[right + 3, y(0)], [right - 3, y(0) - 3], [right - 3, y(0) + 3]],
            [[x(0), top - 3], [x(0) - 3, top + 3], [x(0) + 3, top + 3]]
        ]){
            context.beginPath();
            points.forEach(([px, py], index) => index ? context.lineTo(px, py) : context.moveTo(px, py));
            context.closePath();
            context.fillStyle = "black";
            context.fill();
        }
        context.font = "12px Arial, sans-serif";
        context.fillStyle = "black";
        const labelStep = size < 320 ? 2 : 1;
        for(let tick = LOW + 1; tick < HIGH; tick++){
            if(!tick) continue;
            stroke([[x(tick), y(0) - 3.5], [x(tick), y(0) + 3.5]], "black", .8);
            stroke([[x(0) - 3.5, y(tick)], [x(0) + 3.5, y(tick)]], "black", .8);
            if(tick % labelStep) continue;
            context.textAlign = "center";
            context.textBaseline = "top";
            context.fillText(String(tick), x(tick), y(0) + 7);
            context.textAlign = "right";
            context.textBaseline = "middle";
            context.fillText(String(tick), x(0) - 7, y(tick));
        }
        context.textAlign = "right";
        context.textBaseline = "top";
        context.fillText("0", x(0) - 7, y(0) + 7);
        context.font = "14px Arial, sans-serif";
        context.fillText("x", Math.min(size - 2, right + 5), y(0) + 8);
        context.textBaseline = "bottom";
        context.fillText("y", x(0) - 8, Math.max(14, top + 1));
        return geometry;
    }

    function mount(container, graph){
        const canvas = root.document.createElement("canvas");
        canvas.className = "training-graph";
        canvas.setAttribute("role", "img");
        const kind = graph.type === "quadratic" ? "kwadratowej" : "liniowej";
        canvas.setAttribute("aria-label", `Wykres funkcji ${kind} w układzie współrzędnych z siatką jednostkową.`);
        canvas.textContent = `Wykres funkcji ${kind}.`;
        container.appendChild(canvas);
        const paint = () => draw(canvas, graph, root.devicePixelRatio || 1);
        const observer = root.ResizeObserver ? new root.ResizeObserver(paint) : null;
        observer?.observe(canvas);
        root.addEventListener?.("resize", paint);
        paint();
        return {canvas, destroy(){
            observer?.disconnect();
            root.removeEventListener?.("resize", paint);
        }};
    }

    const api = Object.freeze({linearGeometry, quadraticGeometry, draw, mount});
    if(typeof module === "object" && module.exports) module.exports = api;
    else root.DSSpeedGraphs = api;
})(typeof window === "object" ? window : globalThis);
