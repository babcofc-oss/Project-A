US_RESEARCH_JURISDICTIONS = frozenset(
    'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN '
    'MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VA WA WV '
    'WI WY AS GU MP PR VI'.split()
)

def in_us_research_scope(person):
    location = person.get('location')
    state = location.get('state') if isinstance(location, dict) else None
    return isinstance(state, str) and state in US_RESEARCH_JURISDICTIONS

def partition_us_records(records):
    included, excluded = [], 0
    for person in records:
        if in_us_research_scope(person):
            included.append(person)
        else:
            excluded += 1
    return included, excluded
