"""Fictional data vocabulary. No network or real customer records are used."""

FIRST = """
Maya Liam Nia Eli Ava Jo Sam Kai Noah Aria Owen Isla Mia Luke Ethan
Amara Nina Alex Raj Sita Amir Maria Mateo Ana Ben June Daniel Lily Asha
Mina Riya Omar Aiden Emma Lucas Leo Grace Priya Nora Zoe Leah
Oliver Elijah Hazel Sophia Caleb Rosa Iris Henry Dev Natalie Andre Avery
Simon Hana Sofia Kiran Andy Tara Anika Max Taylor Jordan Carmen Yusuf
""".split()

LAST = """
Shah Chen Brooks Ortiz Reed Park Rai Kim Brown Garcia Nguyen Jones Silva
Smith Wang Wilson Ali Patel Johnson Scott Miller Davis Nelson Singh Zhang
Anderson Hall Taylor Cruz Perez Das Sanchez Brownlee Martinez Jackson
Sharma Murphy Khadka Flores Wright Lewis Moore Washington Cohen
Baker Green Adams White Black Diaz Bennett Peterson Rivera Walker
O'Neil Clark Ford Gomez Thomas Lopez Allen Hill Young Lee Campbell
""".split()

# State code, full state name and cities, used by both the database and questions.
LOCATIONS = [
    ("IN", "Indiana", ["Bloomington", "Indianapolis", "Evansville", "Fort Wayne"]),
    ("AR", "Arkansas", ["Jonesboro", "Little Rock", "Fayetteville"]),
    ("KY", "Kentucky", ["Louisville", "Lexington"]),
    ("TN", "Tennessee", ["Nashville", "Memphis"]),
    ("IL", "Illinois", ["Chicago", "Springfield"]),
    ("OH", "Ohio", ["Cincinnati", "Columbus"]),
    ("CA", "California", ["Los Angeles", "San Francisco", "San Diego"]),
    ("TX", "Texas", ["Austin", "Dallas", "Houston"]),
    ("NY", "New York", ["Buffalo", "New York City"]),
    ("CO", "Colorado", ["Denver", "Boulder"]),
    ("FL", "Florida", ["Orlando", "Miami"]),
    ("MI", "Michigan", ["Detroit", "Ann Arbor"]),
    ("OR", "Oregon", ["Portland", "Eugene"]),
    ("WA", "Washington", ["Seattle", "Tacoma"]),
    ("GA", "Georgia", ["Atlanta", "Savannah"]),
    ("AZ", "Arizona", ["Tucson", "Phoenix"]),
    ("PA", "Pennsylvania", ["Philadelphia", "Pittsburgh"]),
    ("MA", "Massachusetts", ["Boston", "Cambridge"]),
    ("MO", "Missouri", ["St. Louis", "Kansas City"]),
    ("WI", "Wisconsin", ["Madison", "Milwaukee"]),
]

# Each item has a base price in cents. Each brand sells its own version.
CATALOG = {
    "Stationery": {
        "Grid Notebook": 850,
        "Gel Pen Set": 1000,
        "Planner": 1500,
        "Sketchbook": 1200,
        "Marker Set": 750,
    },
    "Drinks": {
        "Cold Brew": 450,
        "Green Tea": 375,
        "Lemonade": 350,
        "Sparkling Water": 275,
        "Orange Juice": 500,
    },
    "Accessories": {
        "Canvas Tote": 1800,
        "Leather Wallet": 3200,
        "Key Ring": 600,
        "Sunglasses": 2500,
        "Card Holder": 1250,
    },
    "Office": {
        "Desk Lamp": 3200,
        "Desk Mat": 1600,
        "Pen Cup": 750,
        "Office Chair": 12500,
        "Paper Tray": 1350,
    },
    "Electronics": {
        "USB Hub": 3200,
        "Wireless Mouse": 2700,
        "Keyboard": 5400,
        "Headphones": 8900,
        "Webcam": 6300,
    },
    "Kitchen": {
        "Coffee Mug": 1000,
        "Cutting Board": 2300,
        "Lunch Box": 1650,
        "Tea Kettle": 4900,
        "Chef's Knife": 3500,
    },
    "Outdoors": {
        "Tent": 15500,
        "Day Pack": 6800,
        "Camp Stove": 5600,
        "Hammock": 4200,
        "Water Bottle": 2100,
    },
    "Fitness": {
        "Yoga Mat": 2600,
        "Jump Rope": 1400,
        "Foam Roller": 2150,
        "Dumbbell": 3350,
        "Resistance Band": 850,
    },
    "Home": {
        "Throw Blanket": 4200,
        "Candle": 950,
        "Bath Towel": 1350,
        "Wall Clock": 2750,
        "Photo Frame": 1550,
    },
    "Apparel": {
        "Rain Jacket": 7900,
        "Cotton Shirt": 2100,
        "Wool Socks": 1250,
        "Hoodie": 4400,
        "Baseball Cap": 1800,
    },
    "Garden": {
        "Clay Pot": 1250,
        "Watering Can": 1700,
        "Garden Gloves": 850,
        "Pruning Shears": 2290,
        "Seed Tray": 950,
    },
    "Audio": {
        "Studio Mic": 11500,
        "Speaker": 6800,
        "Soundbar": 14500,
        "Record Player": 18900,
        "Mic Stand": 2850,
    },
}
BRANDS = {"": 100, "Summit": 115, "River": 90, "Atlas": 130, "Willow": 105}
