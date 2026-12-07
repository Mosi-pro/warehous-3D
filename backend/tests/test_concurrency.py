"""Transaktionssicherheit unter Last (nur mit PostgreSQL aussagekräftig)."""
import os
import threading
import uuid

import pytest

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL", "").startswith("postgresql"), reason="benötigt PostgreSQL")


def test_parallel_orders_never_oversell(client, employee):
    p = next(x for x in client.get("/api/products", headers=employee).json() if x["sku"] == "WF-1010")  # 4 Stück
    results = []

    def buy():
        r = client.post("/api/orders", headers={**employee, "Idempotency-Key": str(uuid.uuid4())},
                        json={"items": [{"product_id": p["id"], "quantity": 1}]})
        results.append(r.status_code)

    threads = [threading.Thread(target=buy) for _ in range(10)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results.count(201) == 4
    assert results.count(409) == 6
    after = next(x for x in client.get("/api/products", headers=employee).json() if x["sku"] == "WF-1010")
    assert after["stock_reserved"] == 4 and after["stock_available"] == 0
