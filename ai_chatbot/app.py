import json
import re
from pathlib import Path

from flask import Flask, jsonify, request
from flask_cors import CORS
from nltk.stem import PorterStemmer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

app = Flask(__name__)
CORS(app)

stemmer = PorterStemmer()
DATA_FILE = Path(__file__).parent / "data" / "faqs.json"

with open(DATA_FILE, "r", encoding="utf-8") as file:
    faqs = json.load(file)


def preprocess(text):
    words = re.findall(r"[a-zA-Z0-9]+", text.lower())
    return " ".join(stemmer.stem(word) for word in words)


# Include the main question and its common variations in the training text.
faq_texts = []
faq_indexes = []

for index, faq in enumerate(faqs):
    for question in [faq["question"]] + faq.get("questions", []):
        faq_texts.append(preprocess(question))
        faq_indexes.append(index)

word_vectorizer = TfidfVectorizer(ngram_range=(1, 2), stop_words="english")
char_vectorizer = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 5))

word_matrix = word_vectorizer.fit_transform(faq_texts)
char_matrix = char_vectorizer.fit_transform(faq_texts)


def find_answer(user_question):
    cleaned_question = preprocess(user_question)

    if not cleaned_question.strip():
        return None, 0

    word_question = word_vectorizer.transform([cleaned_question])
    char_question = char_vectorizer.transform([cleaned_question])

    word_scores = cosine_similarity(word_question, word_matrix)[0]
    char_scores = cosine_similarity(char_question, char_matrix)[0]

    # Word similarity understands shared terms; character similarity helps
    # with spelling differences and slightly different wording.
    scores = (word_scores * 0.65) + (char_scores * 0.35)
    best_position = scores.argmax()
    best_score = float(scores[best_position])

    if best_score < 0.22:
        return None, best_score

    faq = faqs[faq_indexes[best_position]]
    return faq, best_score


@app.get("/health")
def health():
    return jsonify({"status": "ok", "service": "CARTFORGE FAQ chatbot"})


@app.post("/chat")
def chat():
    data = request.get_json(silent=True) or {}
    question = str(data.get("message", "")).strip()

    if not question:
        return jsonify({"answer": "Please type a question so I can help.", "matched": False}), 400

    if len(question) > 500:
        return jsonify({"answer": "Please keep your question under 500 characters.", "matched": False}), 400

    faq, score = find_answer(question)

    if faq is None:
        return jsonify({
            "answer": "Sorry, I couldn't find a close FAQ for that question. Please try asking in a different way or contact the store for help.",
            "matched": False,
            "confidence": round(score, 3)
        })

    return jsonify({
        "answer": faq["answer"],
        "category": faq["category"],
        "matched_question": faq["question"],
        "matched": True,
        "confidence": round(score, 3)
    })


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5001, debug=False)
