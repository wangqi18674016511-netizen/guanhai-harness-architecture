.PHONY: test demo serve
export PYTHONDONTWRITEBYTECODE := 1
PORT ?= 8765

test:
	python3 -m unittest discover -s tests -p "test_*.py" -v

demo:
	python3 -m src.run_demo

serve:
	@echo "http://localhost:$(PORT)/web/"
	python3 -m http.server $(PORT)
