"""Local constrained classification only. No model text or tools leave this process."""
import argparse
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

from llama_cpp import Llama, LlamaGrammar

parser = argparse.ArgumentParser()
parser.add_argument("model", help="Path to a trusted Qwen2.5 Instruct GGUF")
parser.add_argument("--port", type=int, default=11435)
args = parser.parse_args()
llm = Llama(model_path=args.model, n_ctx=1024, n_threads=4, n_threads_batch=5,
            verbose=False, seed=19)
choices = dict(zip('ABCDEFGH', ['explain', 'priority', 'compare', 'history', 'quality', 'sensitivity', 'status', 'decline']))
grammar = LlamaGrammar.from_string('root ::= [ABCDEFGH]', verbose=False)
prompt = """<|im_start|>system
Route a solar maintenance question to the closest action. Return a single matching letter.
A: Explain why output fell. Check weather, peers or inverter anomalies.
B: Rank problems for inspection. Decide which unit crews should investigate first.
C: Compare plants, summarize fleet performance, report energy totals.
D: Look up recurring issues in past days or historical trends.
E: Check missing samples, coverage, data quality or source reliability.
F: Simulate another detection threshold or sensitivity.
G: Look up an inspection's current status or approval stage.
H: Unsupported request.<|im_end|>
<|im_start|>user
"""


def classify(text):
    if not isinstance(text, str) or not 1 <= len(text) <= 500 or '<|' in text:
        raise ValueError('Invalid input')
    result = llm(prompt+text+'<|im_end|>\n<|im_start|>assistant\n',
                 grammar=grammar, max_tokens=1, temperature=0)
    label = result["choices"][0]["text"].strip()
    return choices[label]


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if self.path != "/intent" or not 1 <= length <= 8192 or self.headers.get("Origin"):
                self.send_error(400)
                return
            body = json.loads(self.rfile.read(length))
            tool = classify(body["messages"][-1]["content"])
            out = json.dumps({"tool": tool}).encode()
        except (IndexError, KeyError, ValueError, TypeError, RuntimeError):
            self.send_error(422)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        try:
            self.wfile.write(out)
        except (BrokenPipeError, ConnectionResetError):
            pass


if __name__ == "__main__":
    HTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
