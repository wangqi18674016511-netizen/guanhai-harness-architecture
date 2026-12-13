.PHONY: test demo
export PYTHONDONTWRITEBYTECODE := 1

test:
	python3 -m unittest discover -s tests -p "test_*.py" -v

demo:
	python3 -m src.run_demo
