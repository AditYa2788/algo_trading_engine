from matching_engine import OrderBook

class DummyRedis:
    def publish(self, *args, **kwargs):
        pass

    def lpush(self, *args, **kwargs):
        pass

    def ltrim(self, *args, **kwargs):
        pass

    
def print_state(engine, title):
    print(f"\n--- {title} ---")
    print("BIDS:", engine.bids)
    print("ASKS:", engine.asks)
    print("ORDER_MAP:", engine.order_map)

def test_multi_level_fill():
    engine = OrderBook()

    # disable redis side effects
    engine.redis = DummyRedis()
    engine.save_trade = lambda *args, **kwargs: None
    engine.broadcast_depth = lambda *args, **kwargs: None

    engine.place_order({
        "order_id": "s1",
        "user_id": "u2",
        "side": "SELL",
        "type": "LIMIT",
        "price": 100,
        "qty": 2
    })

    engine.place_order({
        "order_id": "s2",
        "user_id": "u3",
        "side": "SELL",
        "type": "LIMIT",
        "price": 101,
        "qty": 3
    })

    engine.place_order({
        "order_id": "b1",
        "user_id": "u1",
        "side": "BUY",
        "type": "LIMIT",
        "price": 101,
        "qty": 4
    })

    print_state(engine, "After Multi-Level Fill")

test_multi_level_fill()